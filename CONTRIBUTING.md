# Contributing

Thanks for helping improve Locaith AI Agent.

## Before you start

- Found a bug or have an idea? Open an issue on GitHub. For a security problem follow [`SECURITY.md`](SECURITY.md) instead of opening an issue.
- For anything bigger than a small fix, open an issue first so we can agree on the approach before you spend time on it.

## Build and test

You need Node 20 or later.

```
cd extension
npm ci
npm run typecheck
npm test
npm run build:cli      # writes dist-cli/locaith.cjs, the terminal app
```

The tests for the Python package that ships the terminal app run with `python -m unittest discover -s packages/locaith-cli-py/tests`.

The Market skills inside the release packages are not stored in this repository: run `node scripts/fetch-market-sources.mjs --dest <folder>` then `node scripts/build-market.mjs --src <folder>` in `extension/` to rebuild them from the open-source repositories listed in the first script; a test that needs them skips itself when they are missing. The build leaves out any skill file that looks like a key or token (`scripts/secret-scan.mjs`), and `npm run package` checks the finished `.vsix`, nested archives included (`scripts/check-package-secrets.mjs`): the VS Code Marketplace turns down a package that contains anything it reads as a secret.

## Pull requests

- Keep a change focused, and add or update tests in `extension/test/`.
- User-visible text is kept in string tables in Vietnamese and English — change both languages.
- Run `npm run typecheck` and `npm test` before you push.
- Say what changed and why, and link the issue.

## License of contributions

The project is licensed under the Functional Source License, Version 1.1, ALv2 Future License (see [`LICENSE`](LICENSE)). By opening a pull request you confirm that you wrote the change, or have the right to submit it, and that it may be distributed under that license. Locaith may ask for a contributor agreement before merging a larger change.
