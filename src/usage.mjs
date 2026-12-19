import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readerPath = path.join(projectRoot, "src", "usage_reader.py");

async function runReader(executable, args) {
  const { stdout } = await execFileAsync(executable, [...args, readerPath], {
    cwd: projectRoot,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 60_000
  });
  return JSON.parse(stdout);
}

export async function readLocalUsage() {
  const configuredPython = process.env.COPILOTTOOLS_PYTHON;
  const candidates = configuredPython
    ? [[configuredPython, []]]
    : process.platform === "win32"
      ? [["python", []], ["py", ["-3"]]]
      : [["python3", []], ["python", []]];

  let lastError;
  for (const [executable, args] of candidates) {
    try {
      return await runReader(executable, args);
    } catch (error) {
      lastError = error;
      if (configuredPython || (error.code !== "ENOENT" && error.code !== 9009)) {
        break;
      }
    }
  }

  throw new Error(
    `Could not read local usage data. Install Python 3 or set COPILOTTOOLS_PYTHON. ${lastError?.message ?? ""}`.trim()
  );
}

export async function readAccountQuota() {
  const { CopilotClient } = await import("@microsoft/copilot-sdk");
  const client = new CopilotClient({ mode: "coding-agent" });
  let result;
  let requestError;
  try {
    await client.start();
    result = await client.rpc.account.getQuota({});
  } catch (error) {
    requestError = error;
  }

  let stopErrors;
  try {
    stopErrors = await client.stop();
  } catch (error) {
    stopErrors = [error];
  }
  if (requestError && stopErrors.length) {
    throw new AggregateError(
      [requestError, ...stopErrors],
      `Quota request failed and Copilot SDK shutdown reported errors: ${errorMessage(requestError)}; ` +
        `shutdown: ${stopErrors.map(errorMessage).join("; ")}`
    );
  }
  if (requestError) {
    throw requestError;
  }
  if (stopErrors.length) {
    throw new AggregateError(stopErrors, "Copilot SDK shutdown reported errors.");
  }

  return normalizeQuotaSnapshots(result.quotaSnapshots ?? {});
}

export function normalizeQuotaSnapshots(snapshots) {
  return Object.entries(snapshots).map(([type, snapshot]) => {
    if (!snapshot) {
      return {
        type,
        used: null,
        entitlement: null,
        remaining: null,
        remainingPercentage: null,
        usedPercentage: null,
        resetDate: null,
        isUnlimited: false
      };
    }

    const entitlement = finiteNumber(snapshot.entitlementRequests);
    const used = finiteNumber(snapshot.usedRequests);
    const isUnlimited = snapshot.isUnlimitedEntitlement === true || entitlement === -1;
    const remainingPercentage = validPercentage(snapshot.remainingPercentage);
    const remaining =
      !isUnlimited && entitlement !== null && entitlement >= 0 && used !== null
        ? Math.max(0, entitlement - used)
        : null;

    return {
      type,
      used,
      entitlement,
      remaining,
      remainingPercentage,
      usedPercentage: isUnlimited
        ? null
        : remainingPercentage !== null
          ? 100 - remainingPercentage
          : entitlement !== null && entitlement > 0 && used !== null
            ? Math.min(100, Math.max(0, (used / entitlement) * 100))
            : null,
      resetDate: typeof snapshot.resetDate === "string" ? snapshot.resetDate : null,
      isUnlimited
    };
  });
}

export function quotaAdvice(quotaSnapshots, now = new Date()) {
  const premium = quotaSnapshots.find((item) => item.type === "premium_interactions");
  if (!premium) {
    return {
      level: "unknown",
      message: "Premium quota data is unavailable; token totals alone cannot show quota usage."
    };
  }
  if (premium.isUnlimited) {
    return {
      level: "unlimited",
      message: "Premium quota is unlimited; no need to conserve it. Local token totals are separate."
    };
  }

  const remainingPercentage =
    premium.remainingPercentage ??
    (premium.usedPercentage === null ? null : 100 - premium.usedPercentage);
  if (remainingPercentage === null) {
    return {
      level: "unknown",
      message: "Quota percentage is unavailable; refresh the account snapshot before deciding."
    };
  }

  const resetTime = premium.resetDate ? Date.parse(premium.resetDate) : NaN;
  const hoursToReset = Number.isFinite(resetTime)
    ? (resetTime - now.getTime()) / (60 * 60 * 1000)
    : null;

  if (hoursToReset !== null && hoursToReset < 0) {
    return {
      level: "refresh",
      message: "The reported reset time has passed; refresh quota data before deciding."
    };
  }
  if (remainingPercentage <= 20 && (hoursToReset === null || hoursToReset > 24)) {
    return {
      level: "conserve",
      message: `${remainingPercentage.toFixed(0)}% of premium quota remains; conserve premium requests until reset.`
    };
  }
  if (hoursToReset !== null && hoursToReset <= 24) {
    return {
      level: remainingPercentage >= 50 ? "use-before-reset" : "reset-soon",
      message:
        remainingPercentage >= 50
          ? `${remainingPercentage.toFixed(0)}% remains and quota resets within 24 hours; use it for planned work before reset, but do not generate work just to spend it.`
          : `Quota resets within 24 hours with ${remainingPercentage.toFixed(0)}% remaining; use planned work normally, then it refreshes.`
    };
  }
  return {
    level: "normal",
    message: `${remainingPercentage.toFixed(0)}% of premium quota remains; normal use is fine. Local token totals are separate from premium quota.`
  };
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function validPercentage(value) {
  const percentage = finiteNumber(value);
  return percentage !== null && percentage >= 0 && percentage <= 100 ? percentage : null;
}

export async function createReport() {
  const [historyResult, quotaResult] = await Promise.allSettled([
    readLocalUsage(),
    readAccountQuota()
  ]);
  const report = {
    generatedAt: new Date().toISOString(),
    sources: historyResult.status === "fulfilled" ? historyResult.value.sources : [],
    daily: historyResult.status === "fulfilled" ? historyResult.value.daily : [],
    conversations: historyResult.status === "fulfilled" ? historyResult.value.conversations : [],
    warnings: historyResult.status === "fulfilled" ? historyResult.value.warnings : [],
    quota: quotaResult.status === "fulfilled" ? quotaResult.value : [],
    advice: quotaAdvice(quotaResult.status === "fulfilled" ? quotaResult.value : []),
    errors: []
  };

  if (historyResult.status === "rejected") {
    report.errors.push(`Local usage: ${errorMessage(historyResult.reason)}`);
  }
  if (quotaResult.status === "rejected") {
    report.errors.push(`Account quota: ${errorMessage(quotaResult.reason)}`);
  }
  return report;
}

export function formatReport(report) {
  const lines = ["GitHub Copilot usage", ""];
  if (report.errors.length) {
    lines.push(...report.errors.map((error) => `Error: ${error}`), "");
  }

  lines.push("Account quota");
  if (!report.quota.length) {
    lines.push("  No quota snapshot available.");
  } else {
    for (const item of report.quota) {
      const entitlement = item.isUnlimited ? "unlimited" : displayNumber(item.entitlement);
      const remaining = item.isUnlimited ? "unlimited" : displayNumber(item.remaining);
      const percentage =
        item.remainingPercentage === null ? "n/a" : `${item.remainingPercentage.toFixed(1)}%`;
      lines.push(
        `  ${item.type}: ${displayNumber(item.used)} used (${formatPercentage(item.usedPercentage)}); ` +
          `${remaining} left of ${entitlement} (${percentage} left)` +
          (item.resetDate ? `; resets ${item.resetDate}` : "")
      );
    }
  }

  lines.push("", "Recommendation", `  ${report.advice.message}`);

  lines.push("", "Daily local usage");
  if (!report.daily.length) {
    lines.push("  No token usage records found.");
  } else {
    for (const day of report.daily) {
      lines.push(
        `  ${day.date}: ${displayNumber(day.totalTokens)} tokens; ${displayNumber(day.calls)} calls; ` +
          `${displayNumber(day.conversationCount)} conversations`
      );
    }
  }

  lines.push("", "Conversations");
  if (!report.conversations.length) {
    lines.push("  No conversation usage records found.");
  } else {
    for (const conversation of report.conversations) {
      lines.push(
        `  ${conversation.date} | ${conversation.source} | ${conversation.project} | ` +
          `${displayNumber(conversation.totalTokens)} tokens | ${displayNumber(conversation.calls)} calls`
      );
    }
  }

  if (report.sources.length) {
    lines.push("", "Local sources");
    for (const source of report.sources) {
      lines.push(`  ${source.name}: ${source.status} (${displayNumber(source.records)} records)`);
    }
  }
  if (report.warnings.length) {
    lines.push("", "Warnings", ...report.warnings.map((warning) => `  ${warning}`));
  }
  return lines.join("\n");
}

function displayNumber(value) {
  return value === null || value === undefined ? "n/a" : Number(value).toLocaleString();
}

function formatPercentage(value) {
  return value === null || value === undefined ? "n/a" : `${value.toFixed(1)}% used`;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
