import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReminderDue, isReminderOverdue, sortReminders } from "../web/js/reminders-format.js";

const now = new Date(2026, 5, 15, 12, 0);
const clock = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

test("formatReminderDue says Today and Tomorrow, with a time when one was set", () => {
  const todayAt = new Date(2026, 5, 15, 15, 30);
  assert.equal(formatReminderDue(todayAt.toISOString(), now), `Today ${clock(todayAt)}`);
  assert.equal(formatReminderDue(new Date(2026, 5, 15).toISOString(), now), "Today");
  const tomorrowAt = new Date(2026, 5, 16, 9, 0);
  assert.equal(formatReminderDue(tomorrowAt.toISOString(), now), `Tomorrow ${clock(tomorrowAt)}`);
  assert.equal(formatReminderDue(new Date(2026, 5, 16).toISOString(), now), "Tomorrow");
});

test("formatReminderDue shows the date further out", () => {
  const later = new Date(2026, 6, 4);
  assert.equal(
    formatReminderDue(later.toISOString(), now),
    later.toLocaleDateString([], { month: "short", day: "numeric" }),
  );
});

test("formatReminderDue is empty for no date or a bad one", () => {
  assert.equal(formatReminderDue("", now), "");
  assert.equal(formatReminderDue(null, now), "");
  assert.equal(formatReminderDue("not a date", now), "");
});

test("sortReminders puts dated ones first, soonest first, without touching the input", () => {
  const input = [
    { id: "none" },
    { id: "late", dueDate: "2026-06-20T00:00:00Z" },
    { id: "early", dueDate: "2026-06-10T00:00:00Z" },
  ];
  assert.deepEqual(sortReminders(input).map((r) => r.id), ["early", "late", "none"]);
  assert.equal(input[0].id, "none");
});

test("isReminderOverdue only for a due date in the past", () => {
  assert.equal(isReminderOverdue({ dueDate: "2026-06-10T00:00:00Z" }, now), true);
  assert.equal(isReminderOverdue({ dueDate: "2026-06-20T00:00:00Z" }, now), false);
  assert.equal(isReminderOverdue({}, now), false);
});
