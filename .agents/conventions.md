# Conventions & verifying changes

## Code style

- ESM (`"type": "module"`); match the surrounding style and 2-space indentation.
- New bot capabilities are tool providers under `src/tools/<name>/skill.js` following the
  loader contract (see `architecture.md`) — copy a neighboring provider rather than inventing
  a new shape.
- Don't commit unless asked. Never commit secrets — the repo is public. Secrets are gitignored
  files copied from `Dropbox/dropbox/secret/dash/` by `npm run secrets:pull` (runs automatically on
  `pm2:boot`/`pm2:start`/`pm2:restart`). Edit them in the Dropbox copy; local edits are overwritten
  on the next pull (see `AGENTS.md`).

## Verifying changes

- Lint and test: `npm run lint` and `npm test` (unit tests in `test/**/*.test.js`, pure logic
  with fakes only). Never claim a check ran or passed unless you ran it.
- Syntax: `node --check <changed-file.js>`.
- Behavior: prefer the narrowest `node cli.js …` over restarting the live bot.
- Restart the live bot (`pm2 restart dash-bot`) only when the task calls for deploying.

## Real-world side effects — be careful

`cli.js` and the integration tools perform **real actions**: sending email, creating
Apple/Google reminders and calendar events, reading bank/transaction (Plaid) data, printing,
and consuming the subscription. Don't run side-effecting commands just to "test" — pick the
narrowest read-only path when exploring.
