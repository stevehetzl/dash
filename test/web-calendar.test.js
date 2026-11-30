import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fmtCalDate,
  fmtCalRange,
  calSourceClass,
  renderCalendarEvent,
  calendarCountLabel,
  groupEventsByDay,
  renderCalendarHtml,
} from "../web/js/calendar-format.js";

// Fixed local times so "Today"/"Tomorrow" don't depend on when the test runs.
const now = new Date(2026, 10, 30, 15, 0);
const at = (day, hour) => new Date(2026, 10, day, hour, 0).toISOString();
const ev = (fields) => ({ summary: "Event", calendar: "Home", source: "google", startDate: at(30, 9), endDate: at(30, 10), ...fields });

test("fmtCalDate says Today and Tomorrow, and a date otherwise", () => {
  assert.equal(fmtCalDate(at(30, 23), now), "Today");
  assert.equal(fmtCalDate(new Date(2026, 11, 1, 0, 30).toISOString(), now), "Tomorrow");
  const later = fmtCalDate(new Date(2026, 11, 3, 9).toISOString(), now);
  assert.notEqual(later, "Today");
  assert.notEqual(later, "Tomorrow");
  assert.match(later, /3/);
});

test("fmtCalRange says All day for all-day events", () => {
  assert.equal(fmtCalRange(ev({ allDay: true })), "All day");
  assert.match(fmtCalRange(ev({})), / – /);
});

test("calSourceClass tells Google from Apple", () => {
  assert.equal(calSourceClass({ source: "google" }), "cal-google");
  assert.equal(calSourceClass({ source: "apple" }), "cal-apple");
  assert.equal(calSourceClass({}), "cal-apple");
});

test("renderCalendarEvent escapes what it shows and marks all-day events", () => {
  const html = renderCalendarEvent(ev({ summary: "<b>Lunch</b>", location: "Joe's & Co", calendar: "Work", allDay: true }));
  assert.match(html, /class="cal-event cal-google cal-allday"/);
  assert.match(html, /&lt;b&gt;Lunch&lt;\/b&gt;/);
  assert.match(html, /<div class="cal-location">Joe&#39;s &amp; Co<\/div>/);
  assert.match(html, /<div class="cal-meta">Work<\/div>/);
});

test("renderCalendarEvent falls back to (no title) and omits a missing location", () => {
  const html = renderCalendarEvent(ev({ summary: "" }));
  assert.match(html, /\(no title\)/);
  assert.doesNotMatch(html, /cal-location/);
});

test("calendarCountLabel pluralizes and is empty for none", () => {
  assert.equal(calendarCountLabel([]), "");
  assert.equal(calendarCountLabel([ev({})]), "1 event");
  assert.equal(calendarCountLabel([ev({}), ev({})]), "2 events");
});

test("groupEventsByDay keeps arrival order within and across days", () => {
  const events = [
    ev({ summary: "a", startDate: at(30, 9) }),
    ev({ summary: "b", startDate: new Date(2026, 11, 1, 8).toISOString() }),
    ev({ summary: "c", startDate: at(30, 18) }),
  ];
  const groups = groupEventsByDay(events, now);
  assert.deepEqual([...groups.keys()], ["Today", "Tomorrow"]);
  assert.deepEqual(groups.get("Today").map((e) => e.summary), ["a", "c"]);
  assert.deepEqual(groups.get("Tomorrow").map((e) => e.summary), ["b"]);
});

test("renderCalendarHtml shows the empty state, or a group per day", () => {
  assert.equal(renderCalendarHtml([], now), `<div class="empty">No upcoming events.</div>`);
  const html = renderCalendarHtml([ev({}), ev({ startDate: new Date(2026, 11, 1, 8).toISOString() })], now);
  assert.equal(html.match(/class="cal-day-group"/g).length, 2);
  assert.match(html, /<div class="cal-day-label">Today<\/div>/);
  assert.match(html, /<div class="cal-day-label">Tomorrow<\/div>/);
});
