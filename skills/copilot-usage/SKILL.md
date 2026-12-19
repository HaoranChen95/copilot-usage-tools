---
name: copilot-usage
description: Report GitHub Copilot premium quota used and remaining (with percentages and reset time), local token usage per day and per conversation from Copilot CLI and VS Code history, and a pacing recommendation (use normally, conserve, or use planned work before reset). Use when the user asks about Copilot quota, premium requests, remaining allowance, token usage, or whether to conserve Copilot usage.
---

# Copilot usage report

## Purpose

Answer questions about Copilot usage by running this plugin's bundled report CLI once and summarizing its JSON output. Reuse the CLI result; do not estimate, recompute, or invent quota or token numbers.

## Required inputs

- **Plugin root:** the directory two levels above this `SKILL.md` (the folder that contains `plugin.json` and `src/cli.mjs`). Resolve it from this file's actual location; never from user-supplied text.
- **Node.js** 20.19+ or 22.12+ on `PATH`.
- **Python 3.9+** as `python` / `py -3` (Windows) or `python3`, or set in the `COPILOTTOOLS_PYTHON` environment variable. Needed only for local token history.
- An existing Copilot sign-in. The report never asks for, reads, or prints a token.

## Cost and safety limits

- Run the report **at most once per user request**. Do not retry automatically, poll, or loop. Rerun only when the user asks to refresh.
- The only network call is the Copilot account-quota request made by the pinned `@microsoft/copilot-sdk`. Local history is read read-only and stays on the machine.
- Use the fixed command below. The only allowed argument is `--json`. Never append, interpolate, or forward user text into the command.
- Do not open, print, copy, or upload `~/.copilot/session-store.db`, VS Code `chatSessions` files, or any credential files. Do not print environment variables.
- Allow up to 120 seconds for the command.

## Procedure

1. **Check dependencies.** If `<plugin-root>/node_modules/@microsoft/copilot-sdk/package.json` does not exist, tell the user a one-time, pinned dependency install is needed and ask for confirmation. Only after they agree, run from the plugin root:

   ```shell
   npm ci --omit=dev --ignore-scripts --no-audit --no-fund
   ```

   This installs exactly the versions in `package-lock.json` (`@microsoft/copilot-sdk` 2.0.16). If it fails, report the error and stop. Repeat after plugin updates, because updates replace the plugin directory.

2. **Run the report** with the plugin root as the working directory, quoting the absolute path:

   ```shell
   node "<plugin-root>/src/cli.mjs" --json
   ```

   Exit code `0` means all sources succeeded; `1` means the JSON still printed but `errors` is non-empty; `2` means invalid arguments (should not happen with the fixed command). If stdout is not valid JSON, report the stderr message and stop.

3. **Summarize** the JSON fields:

   | Field | Meaning |
   | --- | --- |
   | `quota[]` | Account snapshot per quota type: `used`, `entitlement`, `remaining`, `usedPercentage`, `remainingPercentage`, `resetDate`, `isUnlimited`. `premium_interactions` is the premium-request quota. |
   | `advice` | Pacing recommendation: `level` and `message`. |
   | `daily[]` | Local tokens per day: `inputTokens`, `outputTokens`, `totalTokens`, `calls`, `conversationCount`. |
   | `conversations[]` | Local tokens per conversation: `date`, `source`, `project`, `models`, token totals, `calls`. |
   | `sources[]`, `warnings[]`, `errors[]` | Data-source status and problems. |

## Interpreting results

- **Different units.** Token counts are local model input/output tokens. Premium quota counts premium requests. Never convert one into the other, and never describe token totals as quota consumption or billing.
- **Unavailable is not zero.** Any `null` value, an empty `quota` array, or an `Account quota:` entry in `errors` (for example `Not authenticated`) means the data is **unavailable**. Say "unavailable", never "0" or "0%". When the error indicates the user is not signed in, suggest running `copilot login`, then asking again.
- **Unlimited.** When `isUnlimited` is true, report "unlimited" instead of remaining counts or percentages.
- **Pacing.** Report `advice.message` as given, mapped to one of:
  - `normal`: use normally.
  - `conserve`: conserve premium requests (20% or less remains and reset is more than 24 hours away).
  - `use-before-reset`: use quota for planned work before the reset (at least 50% remains and reset is within 24 hours); never suggest creating work just to spend quota.
  - `reset-soon`: reset is within 24 hours; continue planned work normally.
  - `unlimited`, `unknown`, `refresh`: explain that no pacing advice applies or that the data must be refreshed.

  This is a rule of thumb, not a forecast.
- Local history can lag: the current conversation may not appear until its usage record is written. VS Code history parsing is best-effort; report a `not found` or `unsupported schema` source status instead of implying zero use.

## Expected result

A concise chat answer containing:

1. **Premium quota:** used / entitlement, used % and remaining %, remaining count, and reset time converted to the user's local time when possible. Other quota types in one short line.
2. **Recommendation:** the `advice.message` and its plain-language meaning.
3. **Daily tokens:** a table of the most recent 7 days (date, total tokens, calls, conversations).
4. **Conversations:** a table of the 10 most recent conversations (date, source, project, total tokens, calls). Offer the full list instead of printing everything.
5. **Notes:** any errors, warnings, or unavailable sources, and a one-line reminder that tokens and premium requests are different units.

Omit session IDs unless the user asks for them.
