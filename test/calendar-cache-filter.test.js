import { test } from "node:test";
import assert from "node:assert/strict";
import { filterEvents } from "../src/tools/jobs/calendar-cache-filter.js";

// Fake events only; every timestamp carries an explicit offset so the results
// don't depend on the machine's time zone.
const events = [
  {
    id: "1", summary: "Dentist", source: "apple", calendar: "Home",
    startDate: "2026-07-28T14:00:00.000Z", endDate: "2026-07-28T15:00:00.000Z",
  },
  {
    id: "2", summary: "Standup", source: "google", calendar: "Work",
    startDate: "2026-07-29T13:00:00.000Z", endDate: "2026-07-29T13:30:00.000Z",
  },
  {
    id: "3", summary: "Overnight", source: "google", calendar: "Home",
    startDate: "2026-07-29T23:00:00.000Z", endDate: "2026-07-30T02:00:00.000Z",
  },
  {
    id: "4", summary: "Reminder", source: "apple", calendar: "Work",
    startDate: "2026-07-31T09:00:00.000Z",
  },
];

const ids = (list) => list.map((e) => e.id);

test("no filters returns every event, unchanged", () => {
  assert.equal(filterEvents(events), events);
  assert.equal(filterEvents(events, {}), events);
});

test("filters by source", () => {
  assert.deepEqual(ids(filterEvents(events, { source: "google" })), ["2", "3"]);
  assert.deepEqual(ids(filterEvents(events, { source: "apple" })), ["1", "4"]);
  assert.deepEqual(filterEvents(events, { source: "outlook" }), []);
});

test("filters by calendar name, exactly", () => {
  assert.deepEqual(ids(filterEvents(events, { calendarName: "Work" })), ["2", "4"]);
  assert.deepEqual(filterEvents(events, { calendarName: "work" }), []);
});

test("combines source and calendar", () => {
  assert.deepEqual(ids(filterEvents(events, { source: "google", calendarName: "Home" })), ["3"]);
});

test("startDate keeps events that end at or after it", () => {
  assert.deepEqual(ids(filterEvents(events, { startDate: "2026-07-29T00:00:00.000Z" })), ["2", "3", "4"]);
  // An event ending exactly at startDate is kept.
  assert.deepEqual(ids(filterEvents(events, { startDate: "2026-07-29T13:30:00.000Z" })), ["2", "3", "4"]);
  assert.deepEqual(ids(filterEvents(events, { startDate: "2026-07-29T13:30:00.001Z" })), ["3", "4"]);
});

test("startDate keeps an event still in progress", () => {
  // "Overnight" started before the range but ends inside it.
  assert.deepEqual(ids(filterEvents(events, { startDate: "2026-07-30T00:00:00.000Z" })), ["3", "4"]);
});

test("an event with no endDate is compared by its startDate", () => {
  assert.deepEqual(ids(filterEvents(events, { startDate: "2026-07-31T09:00:00.000Z" })), ["4"]);
  assert.deepEqual(filterEvents(events, { startDate: "2026-07-31T09:00:00.001Z" }), []);
});

test("endDate keeps events that start at or before it", () => {
  assert.deepEqual(ids(filterEvents(events, { endDate: "2026-07-29T13:00:00.000Z" })), ["1", "2"]);
  assert.deepEqual(ids(filterEvents(events, { endDate: "2026-07-29T12:59:59.999Z" })), ["1"]);
});

test("a date range keeps the events overlapping it", () => {
  const range = { startDate: "2026-07-29T00:00:00.000Z", endDate: "2026-07-29T23:59:59.999Z" };
  assert.deepEqual(ids(filterEvents(events, range)), ["2", "3"]);
});

test("dates with an offset compare by instant", () => {
  // 2026-07-29T09:00-04:00 is 13:00Z, Standup's start.
  assert.deepEqual(ids(filterEvents(events, { endDate: "2026-07-29T09:00:00-04:00" })), ["1", "2"]);
});

test("a Date object works as a bound", () => {
  const range = { startDate: new Date("2026-07-30T00:00:00Z"), endDate: new Date("2026-07-30T23:59:59Z") };
  assert.deepEqual(ids(filterEvents(events, range)), ["3"]);
});

test("all filters together", () => {
  const filters = {
    source: "google",
    calendarName: "Work",
    startDate: "2026-07-29T00:00:00.000Z",
    endDate: "2026-07-29T23:59:59.999Z",
  };
  assert.deepEqual(ids(filterEvents(events, filters)), ["2"]);
});

test("the input array is not modified", () => {
  const copy = structuredClone(events);
  filterEvents(events, { source: "google", startDate: "2026-07-29T00:00:00.000Z" });
  assert.deepEqual(events, copy);
});
