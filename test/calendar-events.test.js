import { test } from "node:test";
import assert from "node:assert/strict";
import { selectEvents, sanitizeEvent } from "../src/tools/apple/calendar-events.js";

// Fake events only, shaped like the EventKit helper's output.
const ev = (over = {}) => ({
  uid: "uid-1", summary: "Weekly sync",
  startDate: "2026-07-28T14:00:00.000Z", endDate: "2026-07-28T15:00:00.000Z",
  location: "Room 1", description: "Notes", url: "https://example.com", allDay: false,
  recurring: false, calendar: "Home", ...over,
});
const config = { calendars: ["Home", "Work", "Birthdays"], titlesOnly: ["Work"] };

test("keeps only the chosen calendars, in start order, marked as Apple's", () => {
  const later = ev({ uid: "b", summary: "Later", startDate: "2026-07-29T14:00:00.000Z", endDate: "2026-07-29T15:00:00.000Z" });
  const events = selectEvents([later, ev(), ev({ uid: "c", calendar: "Someone else's" })], config);
  assert.deepEqual(events.map((e) => e.uid), ["uid-1", "b"]);
  assert.ok(events.every((e) => e.source === "apple"));
});

test("drops the copy of an event two calendars of the same name both hold", () => {
  const birthday = { calendar: "Birthdays", summary: "A birthday" };
  assert.equal(selectEvents([ev({ ...birthday, uid: "a" }), ev({ ...birthday, uid: "b" })], config).length, 1);
});

test("keeps every occurrence of a recurring event", () => {
  const next = { startDate: "2026-08-04T14:00:00.000Z", endDate: "2026-08-04T15:00:00.000Z" };
  const events = selectEvents([ev({ recurring: true }), ev({ recurring: true, ...next })], config);
  assert.deepEqual(events.map((e) => e.recurring), [true, true]);
});

test("skips an event with no start or end", () => {
  assert.deepEqual(selectEvents([ev({ startDate: null }), ev({ endDate: null })], config), []);
});

test("a titles-only calendar's event keeps only its title and times", () => {
  const work = sanitizeEvent(ev({ calendar: "Work" }), config);
  assert.equal(work.summary, "Weekly sync");
  assert.deepEqual([work.location, work.description, work.url], [null, null, null]);
  assert.equal(selectEvents([ev({ calendar: "Work" })], config)[0].location, null);
  assert.equal(sanitizeEvent(ev(), config).location, "Room 1");
});

test("matches calendar names whatever their spacing, and tidies them", () => {
  const events = selectEvents([ev({ calendar: "Work " }), ev({ calendar: " Home" })], config);
  assert.deepEqual(events.map((e) => e.calendar), ["Work", "Home"]);
  assert.equal(events[0].location, null);
});
