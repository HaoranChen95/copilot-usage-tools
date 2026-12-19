const vscode = require("vscode");
const crypto = require("node:crypto");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

let panel;
let statusItem;
let cachedReport;
let refreshInProgress;

async function loadUsageModule(context) {
  const moduleUrl = pathToFileURL(path.join(context.extensionPath, "src", "usage.mjs"));
  return import(moduleUrl.href);
}

async function refresh(context, notify) {
  if (refreshInProgress) {
    return refreshInProgress;
  }
  refreshInProgress = (async () => {
    statusItem.text = "$(sync~spin) Copilot";
    statusItem.tooltip = "Refreshing local usage and Copilot quota";
    try {
      const { createReport } = await loadUsageModule(context);
      cachedReport = await createReport();
      updateStatus();
      renderPanel();
      if (notify && cachedReport.errors.length) {
        vscode.window.showWarningMessage(cachedReport.errors.join(" "));
      } else if (notify) {
        vscode.window.showInformationMessage("Copilot usage refreshed.");
      }
      return cachedReport;
    } catch (error) {
      statusItem.text = "$(warning) Copilot";
      statusItem.tooltip = error.message;
      if (notify) {
        vscode.window.showErrorMessage(`Copilot usage refresh failed: ${error.message}`);
      }
      throw error;
    } finally {
      refreshInProgress = undefined;
    }
  })();
  return refreshInProgress;
}

function updateStatus() {
  const premium = cachedReport?.quota?.find((item) => item.type === "premium_interactions");
  if (premium && premium.remainingPercentage !== null) {
    statusItem.text = `$(copilot) Copilot ${premium.remainingPercentage.toFixed(0)}%`;
    statusItem.tooltip =
      premium.remaining === null
        ? `Premium interactions: ${premium.remainingPercentage.toFixed(1)}% remaining`
        : `Premium interactions: ${premium.remaining} remaining of ${premium.entitlement}`;
  } else {
    statusItem.text = "$(copilot) Copilot";
    statusItem.tooltip = "Click to view Copilot usage";
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderPanel() {
  if (!panel) {
    return;
  }
  if (!cachedReport) {
    panel.webview.html = pageHtml("Loading Copilot usage…");
    return;
  }
  const nonce = crypto.randomBytes(16).toString("base64");
  const reportJson = JSON.stringify(cachedReport).replaceAll("<", "\\u003c");
  panel.webview.html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Copilot Usage</title>
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 18px; }
    button { color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; padding: 6px 12px; cursor: pointer; }
    table { border-collapse: collapse; width: 100%; margin: 8px 0 24px; }
    th, td { text-align: left; padding: 7px; border-bottom: 1px solid var(--vscode-panel-border); }
    .muted { color: var(--vscode-descriptionForeground); }
    .error { color: var(--vscode-errorForeground); }
    .advice { border-left: 3px solid var(--vscode-textLink-foreground); padding: 8px 12px; }
    .advice.conserve { border-color: var(--vscode-editorWarning-foreground); }
    .advice.use-before-reset, .advice.reset-soon { border-color: var(--vscode-editorWarning-foreground); }
  </style>
</head>
<body>
  <h1>GitHub Copilot usage</h1>
  <button id="refresh">Refresh</button>
  <p id="generated" class="muted"></p>
  <h2>Should I conserve quota?</h2><p id="advice" class="advice"></p>
  <h2>Account quota</h2><div id="quota"></div>
  <h2>Daily local usage</h2><div id="daily"></div>
  <h2>Conversations</h2><div id="conversations"></div>
  <h2>Sources and warnings</h2><div id="sources"></div>
  <script nonce="${nonce}">
    const report = ${reportJson};
    const vscode = acquireVsCodeApi();
    const number = value => value === null || value === undefined ? "n/a" : Number(value).toLocaleString();
    const cell = value => { const td = document.createElement("td"); td.textContent = value; return td; };
    const table = (headers, rows) => {
      if (!rows.length) return "No records available.";
      const element = document.createElement("table");
      const head = document.createElement("tr");
      headers.forEach(value => { const th = document.createElement("th"); th.textContent = value; head.appendChild(th); });
      const thead = document.createElement("thead"); thead.appendChild(head); element.appendChild(thead);
      const body = document.createElement("tbody");
      rows.forEach(row => { const tr = document.createElement("tr"); row.forEach(value => tr.appendChild(cell(value))); body.appendChild(tr); });
      element.appendChild(body);
      return element;
    };
    const append = (id, value) => document.getElementById(id).append(value);
    document.getElementById("generated").textContent = "Updated " + new Date(report.generatedAt).toLocaleString();
    document.getElementById("refresh").addEventListener("click", () => vscode.postMessage({ command: "refresh" }));
    report.errors.forEach(error => { const p = document.createElement("p"); p.className = "error"; p.textContent = error; document.body.prepend(p); });
    const advice = report.advice ?? { level: "unknown", message: "Quota advice is unavailable." };
    const adviceLevels = ["unknown", "unlimited", "conserve", "use-before-reset", "reset-soon", "normal", "refresh"];
    document.getElementById("advice").textContent = advice.message;
    document.getElementById("advice").classList.add(adviceLevels.includes(advice.level) ? advice.level : "unknown");
    append("quota", table(
      ["Quota", "Used", "Used %", "Remaining", "Entitlement", "Remaining %", "Resets"],
      report.quota.map(item => [
        item.type, number(item.used),
        item.usedPercentage === null ? "n/a" : item.usedPercentage.toFixed(1) + "%",
        item.isUnlimited ? "unlimited" : number(item.remaining),
        item.isUnlimited ? "unlimited" : number(item.entitlement),
        item.remainingPercentage === null ? "n/a" : item.remainingPercentage.toFixed(1) + "%",
        item.resetDate ?? "n/a"
      ])
    ));
    append("daily", table(
      ["Date", "Input tokens", "Output tokens", "Total tokens", "Calls", "Conversations"],
      report.daily.map(day => [day.date, number(day.inputTokens), number(day.outputTokens), number(day.totalTokens), number(day.calls), number(day.conversationCount)])
    ));
    append("conversations", table(
      ["Date", "Source", "Project", "Models", "Input tokens", "Output tokens", "Total tokens", "Calls"],
      report.conversations.map(item => [item.date, item.source, item.project, item.models.join(", "), number(item.inputTokens), number(item.outputTokens), number(item.totalTokens), number(item.calls)])
    ));
    const sourceRows = report.sources.map(source => [source.name, source.status, number(source.records)]);
    report.warnings.forEach(warning => sourceRows.push(["Warning", warning, ""]));
    append("sources", table(["Source", "Status / details", "Records"], sourceRows));
  </script>
</body>
</html>`;
}

function pageHtml(message) {
  return `<!doctype html><html><body><p>${escapeHtml(message)}</p></body></html>`;
}

function openDashboard(context) {
  if (!panel) {
    panel = vscode.window.createWebviewPanel(
      "copilotUsage",
      "Copilot Usage",
      vscode.ViewColumn.One,
      { enableScripts: true, localResourceRoots: [] }
    );
    panel.onDidDispose(() => {
      panel = undefined;
    });
    panel.webview.onDidReceiveMessage(async (message) => {
      if (message?.command === "refresh") {
        await refresh(context, true).catch(() => undefined);
      }
    });
  }
  renderPanel();
  void refresh(context, false).catch(() => undefined);
}

function activate(context) {
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  statusItem.command = "copilotUsage.openDashboard";
  statusItem.text = "$(copilot) Copilot";
  statusItem.tooltip = "Click to view Copilot usage";
  statusItem.show();
  context.subscriptions.push(
    statusItem,
    vscode.commands.registerCommand("copilotUsage.openDashboard", () => openDashboard(context)),
    vscode.commands.registerCommand("copilotUsage.refresh", () => refresh(context, true))
  );
}

function deactivate() {
  if (panel) {
    panel.dispose();
  }
}

module.exports = { activate, deactivate };
