# AGENTS.md — Dash

Canonical entry point for coding agents (Claude Code, Codex, Copilot). This file stays small
and always-loaded; detailed guides live in `.agents/` and are linked below — read the
relevant one when a task calls for it.

## What Dash is

A personal Telegram bot powered by Codex that manages Steve's files, calendar, tasks,
reminders, email, finances, health, and more. It also serves a web dashboard ("dashapp") and
a voice interface. Runs on Steve's Mac via pm2 (`dash-bot`). Local: `~/dev/dash` ·
GitHub: `git@github.com:stevehetzl/dash.git`.

## Always applies

- **Lint and test** with `npm run lint` (ESLint, `eslint.config.js`) and `npm test`
  (`node --test`: `test/**/*.test.js`). Both must pass; report what you actually ran, never claim
  a check you didn't run. CI (`.github/workflows/ci.yml`, job `test`, required on `main`) runs
  both on every PR. Tests cover pure logic only and use fakes passed in for every outside
  service (Telegram, Google, Plaid, Resend, printing): never a real call, never real
  env vars or personal data in fixtures.
- **`cli.js` and the integration tools do real things** — send email, create reminders/calendar
  events, read bank data, print, consume the subscription. Don't run side-effecting commands
  just to "test." (detail: `.agents/conventions.md`)
- **Don't commit unless asked.** **Never commit secrets — this repo is public.** `config/.env`,
  `config/google-*.json`, `config/health-auto-export.json`, `scripts/plaid-*.pem` etc. are gitignored
  real files copied from `Dropbox/dropbox/secret/dash/` (same relative paths) by `npm run secrets:pull`,
  which runs automatically on `pm2:boot` / `pm2:start` / `pm2:restart`. **Edit secrets in the Dropbox
  copy** — local edits are overwritten on the next pull. New secrets go in Dropbox `config/.env`; add
  the key (blank) to `config/.env.example`.
- **Don't recursively scan** big dirs: OneDrive `storage/`, `voice/venv/`, `voice/training_data/`,
  `logs/`, `node_modules/`, generated reports. Search the smallest relevant path first.
- When Steve mentions an image or anything visual, **proactively check the screencaps folder
  first** — then **delete every `*.png` in it in that same turn**, before moving on to the task
  the screenshot was about. Never leave images behind (command + detail: `.agents/brain.md`).

## Commands

```bash
npm run dev              # bot + voice with --watch  (or: node bot.js)
pm2 restart dash-bot     # apply code changes to the running bot
pm2 logs dash-bot        # logs   ·   pm2 status   # health
node cli.js chat "…"     # exercise the full agent; also gcal / gdrive / gtasks subcommands
node tools.js list       # the tools the agent has; call/help run one (see architecture.md)
npm run lint             # ESLint over the repo (must exit 0)
npm test                 # unit tests via node --test (test/**/*.test.js)
node --check <file.js>   # quick syntax-check of a single file
```

To exercise an existing capability (weather, reminders, calendar, file ops, Google, finances),
prefer `cli.js` over editing `bot.js` just to invoke it.

## How work is tracked

- Every change has an issue on the board (https://github.com/users/stevehetzl/projects/5), in
  priority order. Title in the imperative; a body with context, scope and a "**Done when**"
  checklist; a type label (`bug`, `enhancement`, `chore`, `documentation`, `security`).
- Branch `<issue>-<slug>`, open a PR with `Closes #<issue>`. `main` takes changes by PR (the
  owner, an admin, may still push directly).
- **Nothing deploys automatically:** after a merge the owner pulls on the Mac mini and runs
  `npm run pm2:restart` (or `pm2:boot` / `pm2:start`). Those first pull secrets, then run
  `npm run deps:install` (`scripts/install-deps.sh`): `npm ci` when `package-lock.json` is newer
  than `node_modules/.package-lock.json`, so a merged dependency change takes effect. A bare
  `pm2 restart dash-bot` skips that step; if `npm ci` still fails after a few retries it logs an
  error and pm2 starts anyway. puppeteer's install script is approved by name in `allowScripts`
  in `package.json`, so its upgrades need no re-approval. After `npm ci`, `scripts/check-install-scripts.js` warns about any dependency
  whose install script isn't in `allowScripts` (`--strict` exits 1 instead). Agents in Actions get no dash secrets.

### The cloud agent ([agent-pipeline](https://github.com/stevehetzl/agent-pipeline))

- The owner labels an issue `agent`; the queue starts the implement workflow on it, one at a
  time. The agent branches, changes, checks, and opens a PR labelled `agent-pr`.
- Claude reviews every PR (`review-ok` or `review-changes`); revise answers or fixes findings;
  repair fixes failed CI; resolve merges `main` into conflicting PRs; auto-merge merges once CI
  passed and the review said `review-ok`. A PR touching a held path gets `needs-owner`: here
  `.github/`, `ecosystem.config.cjs`, `scripts/pull-secrets.sh`, `config/`, `.gitignore`,
  `package.json`. `hold` keeps any PR for the owner.
- `agent-stuck` means it needs the owner; `agent-found` issues are follow-ups an agent filed.
- Write issues for the agent with everything it needs in the body: it can't ask.
- The agents' settings (checks, never-do rules, review focus, held paths) are the `with:`
  inputs of the callers in `.github/workflows/`.
- Agents never run `cli.js`, `tools.js call`, `bot.js`, the voice scripts or pm2, and never
  read or write OneDrive or Dropbox paths.

## Detailed guides (read on demand)

- `.agents/architecture.md` — real paths, how tools reach the model via `tools.js`, codex runtime flags, conversation replay.
- `.agents/conventions.md` — code style, the tool-provider contract, verifying changes, side effects.
- `.agents/brain.md` — OneDrive layout, when to read `DASH.md`, the no-scan list, screenshots.
- `.agents/skills/` — invokable skills in Codex `SKILL.md` format (Codex reads this natively; Claude/Copilot via thin invokers). E.g. `/caveman`.
- `.agents/workflows/` — task-specific workflow guides (add new ones here).
- `docs/` — operational/setup reference: `docs/operations.md` (Mac boot), `docs/voice-system.md`,
  `docs/iphone-voice.md`, `docs/mbp-voice-agent.md`.
