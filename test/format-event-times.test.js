import { test, before } from "node:test";
import assert from "node:assert/strict";

// The formatters are built at import time; pin the process time zone first so
// results never depend on the machine running the tests. (UTC on purpose: the
// output must still be in America/New_York.)
process.env.TZ = "UTC";
let withLocalTimes;
before(async () => {
  ({ withLocalTimes } = await import("../src/utils/format-event-times.js"));
});

// Depending on the ICU version, "11:30 PM" may use a narrow no-break space.
const normalize = (value) => (typeof value === "string" ? value.replace(/\s/g, " ") : value);
const localFields = (e) => ({
  startLocal: normalize(e.startLocal),
  endLocal: normalize(e.endLocal),
  startTimeLocal: normalize(e.startTimeLocal),
  endTimeLocal: normalize(e.endTimeLocal),
});

test("a timed event gets New York date-time and time-only fields", () => {
  const [e] = withLocalTimes([
    { id: "a", summary: "Standup", start: "2026-07-29T13:00:00Z", end: "2026-07-29T13:30:00Z" },
  ]);

  assert.deepEqual(localFields(e), {
    startLocal: "Wed, Jul 29, 2026, 9:00 AM",
    endLocal: "Wed, Jul 29, 2026, 9:30 AM",
    startTimeLocal: "9:00 AM",
    endTimeLocal: "9:30 AM",
  });
});

test("the original fields are kept", () => {
  const event = { id: "a", summary: "Standup", start: "2026-07-29T13:00:00Z", end: "2026-07-29T13:30:00Z" };
  const [e] = withLocalTimes([event]);

  assert.equal(e.id, "a");
  assert.equal(e.summary, "Standup");
  assert.equal(e.start, event.start);
  assert.equal(e.end, event.end);
  assert.equal(event.startLocal, undefined, "the input is not mutated");
});

test("startDate/endDate are used when start/end are absent", () => {
  const [e] = withLocalTimes([
    { startDate: "2026-01-15T17:00:00.000Z", endDate: "2026-01-15T18:00:00.000Z" },
  ]);

  assert.deepEqual(localFields(e), {
    startLocal: "Thu, Jan 15, 2026, 12:00 PM",
    endLocal: "Thu, Jan 15, 2026, 1:00 PM",
    startTimeLocal: "12:00 PM",
    endTimeLocal: "1:00 PM",
  });
});

test("an all-day event (date only) keeps its dates and has no times", () => {
  const [e] = withLocalTimes([{ start: "2026-07-29", end: "2026-07-30" }]);

  assert.deepEqual(localFields(e), {
    startLocal: "2026-07-29",
    endLocal: "2026-07-30",
    startTimeLocal: null,
    endTimeLocal: null,
  });
});

test("an event crossing midnight ends on the next day", () => {
  const [e] = withLocalTimes([
    { start: "2026-03-14T23:30:00-04:00", end: "2026-03-15T01:15:00-04:00" },
  ]);

  assert.deepEqual(localFields(e), {
    startLocal: "Sat, Mar 14, 2026, 11:30 PM",
    endLocal: "Sun, Mar 15, 2026, 1:15 AM",
    startTimeLocal: "11:30 PM",
    endTimeLocal: "1:15 AM",
  });
});

test("a UTC time is shown in New York, even when that is the previous day", () => {
  const [e] = withLocalTimes([{ start: "2026-07-30T02:00:00Z", end: "2026-07-30T03:00:00Z" }]);

  assert.equal(normalize(e.startLocal), "Wed, Jul 29, 2026, 10:00 PM");
  assert.equal(normalize(e.endTimeLocal), "11:00 PM");
});

test("missing start or end gives null fields", () => {
  const [noTimes, noEnd] = withLocalTimes([
    { summary: "No times" },
    { start: "2026-07-29T13:00:00Z" },
  ]);

  assert.deepEqual(localFields(noTimes), {
    startLocal: null,
    endLocal: null,
    startTimeLocal: null,
    endTimeLocal: null,
  });
  assert.equal(normalize(noEnd.startTimeLocal), "9:00 AM");
  assert.equal(noEnd.endLocal, null);
  assert.equal(noEnd.endTimeLocal, null);
});

test("an unparseable date-time gives null fields", () => {
  const [e] = withLocalTimes([{ start: "notTadate", end: "2026-13-45T99:00:00Z" }]);

  assert.deepEqual(localFields(e), {
    startLocal: null,
    endLocal: null,
    startTimeLocal: null,
    endTimeLocal: null,
  });
});

test("a non-array is returned unchanged", () => {
  assert.equal(withLocalTimes(undefined), undefined);
  assert.equal(withLocalTimes(null), null);
  const obj = { start: "2026-07-29T13:00:00Z" };
  assert.equal(withLocalTimes(obj), obj);
});

test("an empty list stays empty", () => {
  assert.deepEqual(withLocalTimes([]), []);
});
