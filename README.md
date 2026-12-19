# Copilot Usage Tools

[![CI](https://github.com/HaoranChen95/copilot-usage-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/HaoranChen95/copilot-usage-tools/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

View local GitHub Copilot token usage by day and conversation, plus the signed-in account's quota, used/remaining percentages, and a simple pacing recommendation. The project provides a VS Code dashboard, a CLI report, and an [Agent Plugins 1.0](https://agent-plugins.org) plugin for Copilot CLI and VS Code agent chat.

## Agent plugin

The plugin (`plugin.json` + `skills/copilot-usage/SKILL.md`) lets you ask in agent chat, for example *"How much Copilot quota do I have left?"* or *"Show my Copilot token usage this week"*. The `copilot-usage` skill runs the bundled CLI with a fixed command (`node <plugin-root>/src/cli.mjs --json`) once per request and summarizes premium quota, daily and per-conversation token usage, and the pacing recommendation.

Requirements are the same as the CLI (Node.js, Python 3, Copilot sign-in). The plugin does not ship `node_modules`; on first use the skill asks before running a pinned, production-only install (`npm ci --omit=dev --ignore-scripts`) in the plugin directory. Repeat this after updating the plugin.

### Install in Copilot CLI

```shell
copilot plugin install HaoranChen95/copilot-usage-tools
# or, from a local clone:
copilot plugin install ./copilot-usage-tools
copilot plugin list
```

In a session, check `/skills list` for `copilot-usage`, then ask about your Copilot usage. Reinstall a locally installed plugin after changing it; the CLI caches it.

### Install in VS Code

Run **Chat: Install Plugin From Source** and enter `https://github.com/HaoranChen95/copilot-usage-tools`, or add a local clone to the `chat.pluginLocations` setting. Confirm the plugin and its `copilot-usage` skill in the Extensions view (`@agentPlugins`) and in Agent Customizations diagnostics.

If you are not signed in, quota is reported as unavailable (not zero); run `copilot login` and ask again.

## What it reads

- **Account quota:** the official `@microsoft/copilot-sdk` `account.getQuota` RPC. It uses the SDK's Copilot CLI runtime and existing Copilot sign-in; it does not ask for or store a token.
- **Copilot CLI history:** the local `~/.copilot/session-store.db` database, read-only within a consistent SQLite transaction. Its schema is internal and may change with CLI updates.
- **VS Code history:** local chat session JSON under VS Code's `workspaceStorage/*/chatSessions` folders. VS Code does not expose a stable public usage-history API, so this parser is best-effort and may need updates when VS Code changes its local format.

Only token counts, model identifiers, local dates, and a project label are read for the report. Prompts and responses are not included. No usage history is uploaded or persisted by this tool. The SDK sends an account-quota request to GitHub only when the user opens or refreshes the dashboard (or runs the CLI). SQLite access is read-only.

The quota is the current account snapshot from Copilot, while daily and conversation token totals come from local session records. The active conversation may not appear in local totals until its usage record is written. These are different measurements: token totals should not be interpreted as premium requests or billing units. The dashboard and CLI recommend conserving premium requests when 20% or less remains and reset is more than 24 hours away, or using planned work before a reset within 24 hours when at least 50% remains. Otherwise they recommend normal use. This is a rule of thumb, not a forecast; it never recommends creating work just to spend quota. Missing or unsupported data is shown as unavailable rather than treated as zero.

## Requirements

- VS Code 1.100 or later
- Node.js 20.19 or later (or 22.12 or later)
- Python 3.9 or later
- A Copilot CLI sign-in available to the SDK runtime

## CLI

From this directory:

```powershell
npm ci
npm run usage
npm run usage -- --json
```

Set `COPILOTTOOLS_PYTHON` if Python is not available as `python` (or `py -3` on Windows). Set `COPILOT_HOME` if Copilot CLI uses a non-default configuration directory.

## VS Code

Open this folder in VS Code, run `npm ci`, then press F5 to launch the Extension Development Host. Use **Copilot Usage: Open Dashboard** or click the Copilot status-bar item. **Copilot Usage: Refresh** updates the report.

The dashboard stays local. Local session files can contain private conversation content even though the reader only extracts usage metadata; do not share the underlying files or database.

## Tests

```powershell
npm test
python -m unittest discover -s test -p test_*.py
```

`npm test` also checks the plugin manifest and skill frontmatter.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © HaoranChen95

This project is not affiliated with or endorsed by GitHub or Microsoft. GitHub Copilot is a trademark of GitHub, Inc.
