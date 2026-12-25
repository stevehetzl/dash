import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOUR = 60 * 60 * 1000;

// The cache keeps its state at module level, so each test imports its own copy.
let copies = 0;
const freshCache = () => import(`../src/tools/jobs/calendar-cache.js?copy=${++copies}`);

const snapshotEvent = {
  id: "snap-1",
  summary: "Dentist",
  startDate: new Date(Date.now() + HOUR).toISOString(),
  endDate: new Date(Date.now() + 2 * HOUR).toISOString(),
  allDay: false,
  calendar: "Home",
  source: "apple",
};

function setup(t, timestamp) {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const dir = mkdtempSync(join(tmpdir(), "calendar-cache-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snapshotPath = join(dir, "calendar-cache.json");
  writeFileSync(snapshotPath, JSON.stringify({ timestamp, events: [snapshotEvent] }));
  return snapshotPath;
}

// An Apple source whose fetch stays pending until the test resolves it.
function pendingAppleSource() {
  let resolve;
  const listAppleEvents = () => new Promise((r) => { resolve = r; });
  return { listAppleEvents, finish: (events) => resolve(events) };
}

test("serves a recent snapshot right after start, until the first refresh replaces it", async (t) => {
  const timestamp = Date.now() - 2 * 60 * 1000;
  const snapshotPath = setup(t, timestamp);
  const { startCalendarCache, getCachedEvents, getCacheTimestamp, refreshCalendarCache } = await freshCache();
  const apple = pendingAppleSource();

  const stop = startCalendarCache({ interval: HOUR, snapshotPath, listAppleEvents: apple.listAppleEvents });
  t.after(stop);

  assert.deepEqual(getCachedEvents().map((e) => e.id), ["snap-1"]);
  assert.equal(getCacheTimestamp(), timestamp);

  const fresh = { ...snapshotEvent, id: "fresh-1", summary: "Standup" };
  apple.finish([fresh]);
  await refreshCalendarCache();

  assert.deepEqual(getCachedEvents().map((e) => e.id), ["fresh-1"]);
  assert.ok(getCacheTimestamp() > timestamp);
  const written = JSON.parse(readFileSync(snapshotPath, "utf8"));
  assert.deepEqual(written.events.map((e) => e.id), ["fresh-1"]);
});

test("accepts a snapshot a few hours old at startup, keeping its timestamp", async (t) => {
  const timestamp = Date.now() - 3 * HOUR;
  const snapshotPath = setup(t, timestamp);
  const { startCalendarCache, getCachedEvents, getCacheTimestamp } = await freshCache();

  const stop = startCalendarCache({ interval: HOUR, snapshotPath, listAppleEvents: pendingAppleSource().listAppleEvents });
  t.after(stop);

  assert.deepEqual(getCachedEvents().map((e) => e.id), ["snap-1"]);
  assert.equal(getCacheTimestamp(), timestamp);
});

test("ignores a snapshot older than the startup limit", async (t) => {
  const snapshotPath = setup(t, Date.now() - 2 * 24 * HOUR);
  const { startCalendarCache, getCachedEvents, getCacheTimestamp } = await freshCache();

  const stop = startCalendarCache({ interval: HOUR, snapshotPath, listAppleEvents: pendingAppleSource().listAppleEvents });
  t.after(stop);

  assert.deepEqual(getCachedEvents(), []);
  assert.equal(getCacheTimestamp(), 0);
});

test("a failed Apple read keeps the last Apple events", async (t) => {
  const snapshotPath = setup(t, Date.now() - 60 * 1000);
  const { startCalendarCache, getCachedEvents, refreshCalendarCache } = await freshCache();
  const listAppleEvents = async () => { throw new Error("no access"); };

  t.after(startCalendarCache({ interval: HOUR, snapshotPath, listAppleEvents }));
  await refreshCalendarCache();

  assert.deepEqual(getCachedEvents().map((e) => e.id), ["snap-1"]);
});
