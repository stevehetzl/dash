// Apple Reminders for the dashapp.
//
// Read-only. The list is cached here and refreshed on a timer; clients always
// read the cache.
import { listReminders as appleListReminders } from "../../tools/apple/apple-notes-reminders.js";
import { MIME, openSse, broadcastRaw } from "../http.js";

export function createRemindersArea({ listReminders = appleListReminders } = {}) {
  let remindersCache = { reminders: [], lastFetched: 0, ready: false };
  let remindersRefreshing = false;
  // SSE clients subscribed to reminders updates
  const remindersClients = new Set();

  const snapshot = () => JSON.stringify({ reminders: remindersCache.reminders, ready: remindersCache.ready });

  function broadcastReminders() {
    broadcastRaw(remindersClients, `event: update\ndata: ${snapshot()}\n\n`);
  }

  async function refreshReminders() {
    if (remindersRefreshing) return;
    remindersRefreshing = true;
    try {
      const reminders = await listReminders();
      remindersCache = { reminders, lastFetched: Date.now(), ready: true };
      broadcastReminders();
    } catch (err) {
      console.error("Reminders refresh failed:", err.message);
    } finally {
      remindersRefreshing = false;
    }
  }

  // Warm the cache on boot, then refresh every 2 minutes.
  function start() {
    refreshReminders();
    setInterval(refreshReminders, 2 * 60 * 1000);
  }

  function list(req, res) {
    res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
    res.end(snapshot());
  }

  function stream(req, res) {
    openSse(res);
    // Send current cache immediately
    res.write(`event: update\ndata: ${snapshot()}\n\n`);
    remindersClients.add(res);
    req.on("close", () => remindersClients.delete(res));
    // Trigger a background refresh if cache is stale (>2 min) or empty
    if (!remindersCache.ready || Date.now() - remindersCache.lastFetched > 120_000) {
      refreshReminders();
    }
  }

  function refresh(req, res) {
    // Fire-and-forget background refresh — clients receive the result via SSE.
    refreshReminders();
    res.writeHead(200, { "Content-Type": MIME[".json"] });
    res.end(JSON.stringify({ ok: true, refreshing: remindersRefreshing }));
  }

  return {
    start,
    routes: [
      { method: "GET", path: "/api/reminders", name: "reminders.list", handler: list },
      { method: "GET", path: "/api/reminders/stream", name: "reminders.stream", handler: stream },
      { method: "GET", path: "/api/reminders/refresh", name: "reminders.refresh", handler: refresh },
    ],
  };
}
