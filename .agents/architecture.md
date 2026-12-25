# Architecture

Real paths (the canonical index is `AGENTS.md`; read this when working in the code).

- `bot.js` — entry point: startup and wiring. Sets up the Telegram bot, starts the scheduled jobs and the HTTP server. Runs under pm2 as **`dash-bot`**.
- `src/server/` — the HTTP server (dashapp + its API + voice endpoints). `index.js` builds the server; `router.js` is the route table (method + path/prefix → handler; authorization runs first); `routes/<area>.js` hold the handlers by area (dashapp, jobs, library, nutrition, reminders, conversation, planner, email, finances, voice). Handlers get what they need passed in (agent, deliver, conversations, services, paths). `test/server-routes.test.js` lists every route — add new ones there.
- `src/conversations.js` — the Telegram/voice and dashapp-chat transcripts, `recentTurns()` and `/clear` cutoffs; shared by the Telegram handlers and the server.
- `cli.js` — run Dash capabilities directly for dev/testing (`chat`, `gcal`, `gdrive`, `gtasks`).
- `tools.js` — the shell bridge the agent calls its tools through (see below).
- `src/setup.js` — loads `config/.env`, unsets `ANTHROPIC_API_KEY`, builds services (FileManager, Google managers, etc.).
- `src/agent.js` — the agent. `chat()` runs one `codex exec`, assembles the system prompt, and replays recent turns for continuity.
- `src/llm/` —
  - `backend.js` — keeps `ANTHROPIC_API_KEY` out of the env so the CLI uses the subscription.
  - `codex-p.js` — spawns `codex exec`; owns the runtime flags and the usage log.
  - `one-shot.js` — text-in/out helper with no tools (TTS, email triage).
  - `dash-mcp-server.js`, `json-schema-to-zod.js` — stdio MCP bridge. **Currently unused** (see below); kept for if/when `codex exec` supports MCP.
- `src/tools/loader.js` — discovers tool providers at `src/tools/<name>/skill.js`. Each exports `{ name, tools, systemPrompt, requires?, createHandler, start? }`. Tool providers include apple, google-*, gmail, plaid, oura, weather, onedrive, dynamic-jobs, web, browser, printer, and others — run `node tools.js list` for the current set.
- `native/eventkit/` — a small read-only Swift helper that reads Apple Calendar and Reminders through EventKit, so neither app is opened. `scripts/build-eventkit.sh` (run by `npm run deps:install`) builds it into `data/dash-eventkit.app`; `src/tools/apple/eventkit.js` calls it. Dash only **reads** the calendar and reminders (owner, 2026-12-25): no tool, route or button changes them. macOS gives the access to the process that starts it, so `node` needs Full Access under Privacy & Security > Calendars and > Reminders; from a terminal, that terminal does. `src/tools/apple/calendar-config.js` reads which calendars to use from `dashbook/dash/config/CALENDARS.json` on OneDrive; the names are personal, so never put them in this repo.
- `web/` — dashapp (served by `src/server/`; no bundler). `web/app.js` is a small entry, loaded as `<script type="module">`, that imports the ES modules under `web/js/` and starts the app. Shell: `nav.js` (sidebar pages, tab bar, `setTab` — which lazy-loads each tab — and path routing) with `nav-format.js`, `tabs-scroll.js` (tab-bar arrows), `tab-swipe.js` + `tab-swipe-format.js` (mobile swipe), `composer.js` + `speech-format.js` (the Dash and Telegram composers), `chat.js` (the Chat and Telegram feeds), `status.js` (header pill); Jobs, `jobs.js` + `jobs-format.js`; System, `system-config.js` + `system-config-format.js`. Areas: `format.js`, `time.js`, `csv.js` — pure helpers, tested in `test/web-*.test.js` — and the tabs Calendar, `calendar.js` + `calendar-format.js`; Finances, `finances.js` + `finances-format.js`; API Usage, `api-usage.js` + `api-usage-format.js`; Chat and Telegram messages, `message-feed.js` + `message-feed-format.js`; the food tables — `nutrient-format.js` (pure, tested), `nutrient-table.js` (view toggle, nutrient table, settings cog), `food-groups.js` (Groups), `meal-log.js` (Meal Log), `food-drag.js` (dragging rows), with `ai-panel.js` (Ask Dash panels) and `current-tab.js` (the tab on screen) shared; Planner and Review — `planner-format.js` (pure, tested), `planner-viz.js` (the day chart both draw), `planner.js` (timeline, dragging blocks), `planner-review.js` (day recap); Email, `email.js` + `email-format.js`; Reminders, `reminders.js` + `reminders-format.js`; Library (browser, editor, mobile edit bar, Ask Dash), `library.js` + `library-format.js`; Health, `health.js` + `health-format.js`; Nutrition's Food tab with Add a food and its Ask Dash, `nutrition.js` + `nutrition-format.js`; and `route.js`, reading the route off the path. Every `*-format.js` and `route.js` is pure and tested. `voice/` — Python voice listener (pm2 `dash-voice`).
- `config/.env` — secrets + flags. Gitignored; copied from `Dropbox/dropbox/secret/dash/` by `npm run secrets:pull` (`scripts/pull-secrets.sh`, run automatically on `pm2:boot`/`pm2:start`/`pm2:restart`). Edit the Dropbox copy — local edits are overwritten on the next pull. Never commit it; the repo is public. `config/.env.example` lists the keys.
- HTTP server (`src/server/`, started by `bot.js`, port 3001, binds `0.0.0.0`) — loopback callers are trusted (local voice listener, Tailscale Serve);
  any other caller must send `X-Dash-Token: $DASH_HTTP_TOKEN` or gets a 401.

> `src/tools/<name>/skill.js` modules are **runtime tool providers**, not agent skills.

## How tools reach the model

`codex exec` does **not** expose MCP servers to the model — verified on CLI 0.145.0 and
0.147.0, with production flags and with explicit `-c mcp_servers.*` overrides. A trivial
one-tool MCP server is equally invisible, and `input_tokens` is identical with and without
servers configured. Between the switch to `codex-p` and 2026-08-15, this meant Dash had
none of its own tools and improvised everything with Codex's built-in `exec` shell.

Tools now reach the agent as a **command** instead, over the `exec` channel it does have:

```bash
node tools.js list                    # every tool, grouped by provider
node tools.js help <name>             # one tool's argument schema
node tools.js call <name> '<json>'    # run it; '-' reads JSON from stdin
```

`tools.js` loads providers through the same `loadTools()` and calls the same
`handleToolCall()` as the MCP bridge, so **the tool-provider contract is unchanged** —
adding a tool still means adding it to a `skill.js`. Only stdout carries the result;
provider startup logs go to stderr.

`src/agent.js` injects the roster (names + one-line summaries) into every system prompt
via `_toolIndex()`. Full argument schemas are ~34KB, so they stay behind
`node tools.js help <name>` rather than travelling with each request.

## LLM backend

Dash runs on Steve's **Codex subscription** — `codex exec` under `src/llm/codex-p.js`.
No API tokens are consumed. The `api` (Anthropic) and `claude-p` (Claude Agent SDK)
backends were removed on 2026-08-15; `DASH_LLM_BACKEND` no longer does anything.

Runtime flags worth knowing (`src/llm/codex-p.js`):

- `--ephemeral` — no session transcript is written to `~/.codex/sessions`. Nothing
  resumes these runs, and they otherwise accumulated ~27MB/month of Steve's personal
  conversations.
- `-c project_doc_max_bytes=0` — stops Codex loading this repo's `AGENTS.md` into
  every runtime chat. `--cd DASH_ROOT` is still needed for the project config.
- `--dangerously-bypass-approvals-and-sandbox` — the agent runs unsandboxed with
  `approval_policy: never`.

## Conversation memory

Each run is a fresh process, so continuity is replay: the Telegram handlers in `bot.js` and the
server's chat/voice routes pass the tail of the channel's transcript
(`recentTurns()` in `src/conversations.js`) into `agent.chat(..., { history })`, and
`_formatHistory()` renders it under `## Recent conversation` within a character budget.

- Telegram and voice replay `dashbook/data/telegram.json`; dashapp chat replays `chat.json`.
- Scheduled jobs and the email poller pass no history — they must not pick up whatever
  Steve was chatting about.
- `/clear` writes a cutoff timestamp to `dashbook/data/chat-cutoffs.json`. Nothing is
  deleted; the agent just stops being shown anything older.

There is no long-term memory store. `DASH.md` is the single source of standing facts and
behavioral rules, and Steve edits it directly.
