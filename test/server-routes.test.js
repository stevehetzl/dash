import { test } from "node:test";
import assert from "node:assert/strict";
import { createAreas, buildRoutes } from "../src/server/index.js";
import { createRouter, createRequestHandler, routeMatches } from "../src/server/router.js";
import { createAuthCheck } from "../src/server/http.js";
import { createDashappArea } from "../src/server/routes/dashapp.js";
import { fileURLToPath } from "node:url";

// Fakes only: building the table must not read, watch or call anything.
function fakeDeps() {
  return {
    rootDir: "/nonexistent/dash",
    onedrivePath: "/nonexistent/onedrive",
    services: {},
    agent: { chat: async () => "fake reply" },
    userId: 1,
    deliver: async () => {},
    conversations: {
      messages: [],
      chat: [],
      messagesClients: new Set(),
      chatClients: new Set(),
      recordMessage: () => {},
      recordChat: () => {},
      recentTurns: () => [],
    },
    reminders: { listReminders: async () => [], completeReminder: async () => {} },
  };
}

function buildRouter() {
  return createRouter(buildRoutes(createAreas(fakeDeps())));
}

const html = { accept: "text/html,application/xhtml+xml" };

// Every route the server answered before the split, as [method, url, route name].
// A URL dropped from the table fails here; so does one that reaches the wrong handler.
const EXISTING_ROUTES = [
  // dashapp
  ["GET", "/", "dashapp.index"],
  ["GET", "/index.html", "dashapp.index"],
  ["GET", "/web/app.js", "dashapp.web"],
  ["GET", "/web/styles.css?v=abc", "dashapp.web"],
  ["GET", "/avatars/dash.png", "dashapp.avatars"],
  ["GET", "/telegram-images/123.jpg", "dashapp.telegramImages"],
  ["GET", "/planner", "dashapp.page", html],
  ["GET", "/library/notes/foo.md", "dashapp.page", html],
  // jobs + system
  ["GET", "/api/jobs", "jobs.list"],
  ["GET", "/api/jobs/stream", "jobs.stream"],
  ["GET", "/api/system/jobs-config", "system.jobsConfig"],
  ["POST", "/api/jobs/create", "jobs.create"],
  ["POST", "/api/jobs/delete", "jobs.delete"],
  ["POST", "/api/jobs/toggle", "jobs.toggle"],
  ["POST", "/api/jobs/update-prompt", "jobs.updatePrompt"],
  ["POST", "/api/jobs/update", "jobs.update"],
  ["POST", "/api/system/jobs-config", "system.saveJobsConfig"],
  ["POST", "/api/system/restart", "system.restart"],
  // library
  ["GET", "/api/dashbook/assets/notes/img/a.png", "library.asset"],
  ["GET", "/api/library/items", "library.items"],
  ["GET", "/api/library/stream", "library.stream"],
  ["GET", "/api/library/file/notes/food/chili.md", "library.file"],
  ["POST", "/api/library/save", "library.save"],
  ["POST", "/api/library/assist", "library.assist"],
  // nutrition
  ["GET", "/api/food-logs", "foodLogs.list"],
  ["GET", "/api/groups", "groups.list"],
  ["GET", "/api/nutrition/references?item=Eggs", "nutrition.references"],
  ["GET", "/api/nutrition", "nutrition.table"],
  ["POST", "/api/nutrition/lookup", "nutrition.lookup"],
  ["POST", "/api/nutrition/assist", "nutrition.assist"],
  ["POST", "/api/nutrition/add", "nutrition.add"],
  ["POST", "/api/nutrition/delete", "nutrition.delete"],
  ["POST", "/api/food-logs/assist", "foodLogs.assist"],
  ["POST", "/api/food-logs/save", "foodLogs.save"],
  ["POST", "/api/food-logs/delete", "foodLogs.delete"],
  ["POST", "/api/groups/save", "groups.save"],
  ["POST", "/api/groups/delete", "groups.delete"],
  // reminders
  ["GET", "/api/reminders", "reminders.list"],
  ["GET", "/api/reminders/stream", "reminders.stream"],
  ["GET", "/api/reminders/refresh", "reminders.refresh"],
  ["POST", "/api/reminders/complete", "reminders.complete"],
  // messages + chat
  ["GET", "/api/messages", "messages.list"],
  ["GET", "/api/messages?limit=10", "messages.list"],
  ["GET", "/api/messages/stream", "messages.stream"],
  ["GET", "/api/chat", "chat.list"],
  ["GET", "/api/chat?limit=10", "chat.list"],
  ["GET", "/api/chat/stream", "chat.stream"],
  ["POST", "/api/telegram-message", "messages.send"],
  ["POST", "/api/dash-message", "dash.message"],
  ["POST", "/api/dash-chat", "dash.chat"],
  ["POST", "/api/notify", "notify"],
  // planner
  ["GET", "/api/timeline", "timeline.get"],
  ["GET", "/api/timeline?date=2026-01-15", "timeline.get"],
  ["GET", "/api/review", "review.get"],
  ["GET", "/api/review?date=2026-01-15", "review.get"],
  ["GET", "/api/calendar", "calendar.list"],
  ["GET", "/api/calendar?days=3", "calendar.list"],
  ["POST", "/api/timeline/save", "timeline.save"],
  ["POST", "/api/timeline/refresh-calendar", "timeline.refreshCalendar"],
  // email
  ["GET", "/api/email/message?account=personal&id=abc", "email.message"],
  ["GET", "/api/email", "email.inbox"],
  ["GET", "/api/email?account=professional&refresh=1", "email.inbox"],
  ["POST", "/api/email/send", "email.send"],
  ["POST", "/api/email/mark", "email.mark"],
  ["POST", "/api/email/unsubscribe", "email.unsubscribe"],
  ["POST", "/api/email/assist", "email.assist"],
  // finances
  ["GET", "/api/finances", "finances.summary"],
  ["GET", "/api/api-usage", "finances.apiUsage"],
  // voice
  ["POST", "/phone-voice", "voice.phone"],
  ["POST", "/phone-voice/sync", "voice.phone"],
  ["POST", "/room-voice", "voice.room"],
  ["POST", "/room-voice/sync", "voice.room"],
  ["POST", "/voice", "voice.legacy"],
  ["POST", "/voice/sync", "voice.legacy"],
];

test("every existing route resolves to its handler", () => {
  const router = buildRouter();
  for (const [method, url, name, headers = {}] of EXISTING_ROUTES) {
    const route = router.resolve(method, url, { headers });
    assert.ok(route, `${method} ${url} has no route`);
    assert.equal(route.name, name, `${method} ${url}`);
    assert.equal(typeof route.handler, "function", `${method} ${url}`);
  }
});

test("no URL is claimed by more than one route", () => {
  const { routes } = buildRouter();
  for (const [method, url, , headers = {}] of EXISTING_ROUTES) {
    const matches = routes.filter((r) => routeMatches(r, method, url, { headers }));
    assert.equal(matches.length, 1, `${method} ${url} matches ${matches.map((r) => r.name).join(", ")}`);
  }
});

test("every route in the table is covered by the list above", () => {
  const { routes } = buildRouter();
  const listed = new Set(EXISTING_ROUTES.map(([, , name]) => name));
  for (const route of routes) assert.ok(listed.has(route.name), `${route.name} is not in EXISTING_ROUTES`);
});

test("unknown routes don't resolve", () => {
  const router = buildRouter();
  const misses = [
    ["GET", "/api/nope", html],
    ["GET", "/api/nope", {}],
    ["GET", "/planner", {}], // a page route only when a browser asks for HTML
    ["GET", "/api/jobs?x=1", {}], // exact paths stay exact
    ["GET", "/api/jobs/create", {}], // right path, wrong method
    ["POST", "/api/jobs", {}],
    ["POST", "/", {}],
    ["PUT", "/api/jobs/create", {}],
    ["DELETE", "/api/jobs/delete", {}],
    ["HEAD", "/", html],
  ];
  for (const [method, url, headers] of misses) {
    assert.equal(router.resolve(method, url, { headers }), null, `${method} ${url}`);
  }
});

// ── The request handler ──

function fakeReq({ method = "GET", url = "/", remoteAddress = "127.0.0.1", headers = {} } = {}) {
  return { method, url, headers, socket: { remoteAddress } };
}

function fakeRes() {
  const res = {
    status: null,
    headers: null,
    body: undefined,
    writeHead(status, headers) {
      res.status = status;
      res.headers = headers || null;
      return res;
    },
    end(body) {
      res.body = body;
      return res;
    },
  };
  return res;
}

// The real table with every handler swapped for a spy.
function spiedHandler({ token = "", isAuthorized } = {}) {
  const calls = [];
  const routes = buildRoutes(createAreas(fakeDeps())).map((route) => ({
    ...route,
    handler: (req, res, url) => calls.push({ name: route.name, url }),
  }));
  const handler = createRequestHandler({
    isAuthorized: isAuthorized || createAuthCheck({ token }),
    router: createRouter(routes),
  });
  return { handler, calls };
}

test("a known route reaches its handler with the URL", async () => {
  const { handler, calls } = spiedHandler();
  await handler(fakeReq({ method: "POST", url: "/api/jobs/create" }), fakeRes());
  assert.deepEqual(calls, [{ name: "jobs.create", url: "/api/jobs/create" }]);
});

test("unknown routes get a bare 404", async () => {
  const { handler, calls } = spiedHandler();
  for (const [method, url] of [["GET", "/api/nope"], ["POST", "/api/nope"], ["PATCH", "/api/jobs/update"]]) {
    const res = fakeRes();
    await handler(fakeReq({ method, url }), res);
    assert.equal(res.status, 404, `${method} ${url}`);
    assert.equal(res.body, undefined);
  }
  assert.equal(calls.length, 0);
});

test("unauthorized requests get 401 before any handler runs", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { handler, calls } = spiedHandler({ token: "secret-token" });
  const cases = [
    fakeReq({ method: "POST", url: "/api/jobs/create", remoteAddress: "192.168.1.20" }),
    fakeReq({ method: "GET", url: "/", remoteAddress: "192.168.1.20", headers: { "x-dash-token": "wrong" } }),
    fakeReq({ method: "POST", url: "/room-voice", remoteAddress: "10.0.0.5", headers: { "x-dash-token": "secret-tokeN" } }),
    fakeReq({ method: "GET", url: "/api/nope", remoteAddress: "10.0.0.5" }),
  ];
  for (const req of cases) {
    const res = fakeRes();
    await handler(req, res);
    assert.equal(res.status, 401, `${req.method} ${req.url}`);
    assert.deepEqual(res.headers, { "Content-Type": "text/plain" });
    assert.equal(res.body, "Unauthorized");
  }
  assert.equal(calls.length, 0);
});

test("the authorization check runs before the route is looked up", async (t) => {
  t.mock.method(console, "warn", () => {});
  const order = [];
  const router = { resolve: () => { order.push("resolve"); return null; } };
  const handler = createRequestHandler({ isAuthorized: () => { order.push("auth"); return false; }, router });
  await handler(fakeReq(), fakeRes());
  assert.deepEqual(order, ["auth"]);
});

test("loopback and a matching token are let through", async () => {
  const { handler, calls } = spiedHandler({ token: "secret-token" });
  for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
    await handler(fakeReq({ url: "/api/jobs", remoteAddress }), fakeRes());
  }
  await handler(fakeReq({ url: "/api/jobs", remoteAddress: "192.168.1.20", headers: { "x-dash-token": "secret-token" } }), fakeRes());
  assert.equal(calls.length, 4);
});

test("with no token set, only loopback is authorized", () => {
  const isAuthorized = createAuthCheck({ token: "" });
  assert.equal(isAuthorized(fakeReq({ remoteAddress: "127.0.0.1" })), true);
  assert.equal(isAuthorized(fakeReq({ remoteAddress: "192.168.1.20" })), false);
  assert.equal(isAuthorized(fakeReq({ remoteAddress: "192.168.1.20", headers: { "x-dash-token": "" } })), false);
});

// ── The dashapp's static files ──

// The dashapp is ES modules: a browser refuses to run a module served without a
// JavaScript MIME type, so the entry and everything under web/js/ must get one.
// Reads this repo's own web/ — no personal data.
test("the dashapp's modules are served as JavaScript", async () => {
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const { routes } = createDashappArea({ rootDir, onedrivePath: "/nonexistent/onedrive" });
  const web = routes.find((r) => r.name === "dashapp.web");
  for (const url of ["/web/app.js?v=abc", "/web/js/format.js", "/web/js/calendar.js"]) {
    const res = fakeRes();
    await web.handler(fakeReq({ url }), res, url);
    assert.equal(res.status, 200, url);
    assert.match(res.headers["Content-Type"], /^application\/javascript/, url);
  }
});

// ── POST /api/notify (#55) ──

function notifyCall(body) {
  const delivered = [];
  const area = createAreas({ ...fakeDeps(), deliver: async (text) => delivered.push(text) })
    .find((a) => a.routes.some((r) => r.name === "notify"));
  const route = area.routes.find((r) => r.name === "notify");
  const res = fakeRes();
  const listeners = {};
  const req = { method: "POST", url: "/api/notify", headers: {}, socket: { remoteAddress: "127.0.0.1" },
    on(event, fn) { listeners[event] = fn; return req; } };
  return new Promise((resolve) => {
    const end = res.end;
    res.end = (b) => { end(b); resolve({ res, delivered }); };
    route.handler(req, res, "/api/notify");
    listeners.data?.(typeof body === "string" ? body : JSON.stringify(body));
    listeners.end?.();
  });
}

test("notify delivers the text as is", async () => {
  const { res, delivered } = await notifyCall({ text: "  Replay done: no case got worse.  " });
  assert.equal(res.status, 200);
  assert.deepEqual(delivered, ["Replay done: no case got worse."]);
});

test("notify refuses empty and too-long text without delivering", async () => {
  for (const body of [{}, { text: "   " }, { text: 42 }]) {
    const { res, delivered } = await notifyCall(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(delivered.length, 0);
  }
  const { res, delivered } = await notifyCall({ text: "x".repeat(4001) });
  assert.equal(res.status, 413);
  assert.equal(delivered.length, 0);
});
