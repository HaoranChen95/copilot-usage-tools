# Contributing

Thanks for helping improve Copilot Usage Tools.

## Development setup

Requirements: Node.js 20.19+ or 22.12+, Python 3.9+, and (for quota checks) a Copilot CLI sign-in.

```shell
npm ci
npm test
npm run test:python
```

Set `COPILOTTOOLS_PYTHON` if Python is not available as `python` (or `py -3` on Windows).

## Pull requests

1. Open an issue first for larger changes so the approach can be agreed on.
2. Keep changes focused, and add or update tests for behavior you change.
3. Run `npm test` and `npm run test:python` before opening the pull request; CI runs both on Linux, macOS, and Windows.
4. Update `README.md` and the `Unreleased` section of `CHANGELOG.md` when user-visible behavior changes.
5. Keep `version` in `package.json` and `plugin.json` identical.

## Privacy rules

This tool reads local Copilot history. Contributions must keep these guarantees:

- Read only token counts, model identifiers, dates, and project labels; never prompts, responses, or credentials.
- Open local databases read-only and never upload or persist usage history.
- Never commit real session databases, chat session files, or tokens as test fixtures; use synthetic data.
- Report missing data as unavailable, never as zero.

## Code of conduct

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
