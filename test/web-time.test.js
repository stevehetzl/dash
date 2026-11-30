import { test } from "node:test";
import assert from "node:assert/strict";
import {
  timeToMinutes,
  minutesToTime,
  formatTime,
  formatDays,
  todayLocalISO,
  isoWithOffset,
} from "../web/js/time.js";

test("timeToMinutes reads HH:MM and sorts a missing time last", () => {
  assert.equal(timeToMinutes("00:00"), 0);
  assert.equal(timeToMinutes("09:30"), 570);
  assert.equal(timeToMinutes("7"), 420);
  assert.equal(timeToMinutes(""), Infinity);
  assert.equal(timeToMinutes(undefined), Infinity);
});

test("minutesToTime pads and rounds", () => {
  assert.equal(minutesToTime(0), "00:00");
  assert.equal(minutesToTime(570), "09:30");
  assert.equal(minutesToTime(1439.6), "24:00");
  assert.equal(minutesToTime(65.4), "01:05");
});

test("formatTime renders a 12-hour clock", () => {
  assert.equal(formatTime("00:05"), "12:05 AM");
  assert.equal(formatTime("09:30"), "9:30 AM");
  assert.equal(formatTime("12:00"), "12:00 PM");
  assert.equal(formatTime("23:45"), "11:45 PM");
  assert.equal(formatTime(""), "");
});

test("formatDays names the common sets and orders the rest", () => {
  assert.equal(formatDays([]), null);
  assert.equal(formatDays(undefined), null);
  assert.equal(formatDays(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]), "daily");
  assert.equal(formatDays(["fri", "thu", "wed", "tue", "mon"]), "weekdays");
  assert.equal(formatDays(["sun", "sat"]), "weekends");
  assert.equal(formatDays(["wed", "mon"]), "mon · wed");
});

test("todayLocalISO formats the local date", () => {
  assert.equal(todayLocalISO(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  assert.match(todayLocalISO(), /^\d{4}-\d{2}-\d{2}$/);
});

test("isoWithOffset moves across month and year ends", () => {
  assert.equal(isoWithOffset("2026-11-30", 1), "2026-12-01");
  assert.equal(isoWithOffset("2026-01-01", -1), "2025-12-31");
  assert.equal(isoWithOffset("2028-02-28", 1), "2028-02-29");
  assert.equal(isoWithOffset("2026-03-10", 0), "2026-03-10");
});
