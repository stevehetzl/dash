import { test } from "node:test";
import assert from "node:assert/strict";
import { recurringRowsToEvents, toIsoOrNull } from "../src/tools/apple/calendar-rows.js";

// Fake rows only, shaped like the recurring-fetch JXA script's output.
const row = (over = {}) => ({
  uid: "uid-1", summary: "Weekly sync",
  startDate: "2026-07-28T14:00:00.000Z", endDate: "2026-07-28T15:00:00.000Z",
  location: null, allDay: false, recurrence: "FREQ=WEEKLY",
  excludedDates: ["2026-08-04T14:00:00.000Z"],
  ...over,
});

test("toIsoOrNull accepts dates and ISO strings, rejects missing or invalid", () => {
  assert.equal(toIsoOrNull(new Date("2026-07-28T14:00:00Z")), "2026-07-28T14:00:00.000Z");
  assert.equal(toIsoOrNull("2026-07-28T14:00:00Z"), "2026-07-28T14:00:00.000Z");
  assert.equal(toIsoOrNull(undefined), null);
  assert.equal(toIsoOrNull(null), null);
  assert.equal(toIsoOrNull(""), null);
  assert.equal(toIsoOrNull("not a date"), null);
  assert.equal(toIsoOrNull(new Date(NaN)), null);
});

test("valid rows become events stamped with the calendar", () => {
  const { events, skipped } = recurringRowsToEvents([row()], "Calendar");
  assert.equal(skipped, 0);
  assert.deepEqual(events, [{
    uid: "uid-1", summary: "Weekly sync",
    startDate: "2026-07-28T14:00:00.000Z", endDate: "2026-07-28T15:00:00.000Z",
    location: null, allDay: false, recurrence: "FREQ=WEEKLY", calendar: "Calendar",
    excludedDates: ["2026-08-04T14:00:00.000Z"],
  }]);
});

test("a row missing its start is skipped and counted; the rest are kept", () => {
  const rows = [
    row({ uid: "a" }),
    row({ uid: "b", startDate: undefined }),
    row({ uid: "c" }),
  ];
  const { events, skipped } = recurringRowsToEvents(rows, "Calendar");
  assert.equal(skipped, 1);
  assert.deepEqual(events.map((e) => e.uid), ["a", "c"]);
});

test("a row with a missing or invalid end is skipped", () => {
  const rows = [row({ uid: "a", endDate: null }), row({ uid: "b", endDate: "garbage" }), row({ uid: "c" })];
  const { events, skipped } = recurringRowsToEvents(rows, "Calendar");
  assert.equal(skipped, 2);
  assert.deepEqual(events.map((e) => e.uid), ["c"]);
});

test("bad excluded dates are dropped, missing ones default to empty", () => {
  const { events } = recurringRowsToEvents([
    row({ uid: "a", excludedDates: [null, "2026-08-04T14:00:00.000Z", "nope"] }),
    row({ uid: "b", excludedDates: undefined }),
  ], "Calendar");
  assert.deepEqual(events[0].excludedDates, ["2026-08-04T14:00:00.000Z"]);
  assert.deepEqual(events[1].excludedDates, []);
});

test("non-array input yields no events", () => {
  assert.deepEqual(recurringRowsToEvents(undefined, "Calendar"), { events: [], skipped: 0 });
});
