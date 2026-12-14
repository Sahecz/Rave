# Contributing to Rave

Thanks for helping! Issues and pull requests are welcome in English or Spanish.

## Getting set up

Follow the [Quick start](README.md#quick-start). You only need Node.js 20+; API keys are optional.

## Workflow

1. Open or pick an issue so we can agree on the approach (small fixes can skip this).
2. Fork, create a branch, and keep the change focused.
3. Run the checks before opening a PR:
   ```bash
   cd server && npm test
   cd client && npm run build
   ```
4. Open a pull request using the template. Describe what changed and how you tested it (screenshots help for UI).

## Guidelines

- **Server is the source of truth.** New room features should go through a Socket.IO event handled in `server/index.js`, not client-only state.
- **No secrets in the client.** Anything that needs a credential goes through the server and an env var, documented in `.env.example`.
- **Keep dependencies lean.** Explain why in the PR if you add one.
- Add or update a test in `server/test/` when you change server behavior.

## Reporting bugs

Use the bug report template and include steps to reproduce, browser/OS and server logs if relevant. For security problems, see [SECURITY.md](SECURITY.md) instead.
