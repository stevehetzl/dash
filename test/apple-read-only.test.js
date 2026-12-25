import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import skill from "../src/tools/apple/skill.js";
import { listReminders, snapshotReminders } from "../src/tools/apple/apple-notes-reminders.js";
import { getEvent, listCalendars, listEventsRaw } from "../src/tools/apple/apple-calendar.js";
import { filterEvents } from "../src/tools/jobs/calendar-cache-filter.js";

const readConfig = async () => ({ calendars: ["Home", "Birthdays"], titlesOnly: [] });

const reminder = (over = {}) => ({
  id: "x-apple-reminder://1", name: "Water plants", list: "Home", completed: false,
  completionDate: null, dueDate: null, priority: 0, body: "", ...over,
});

test("the agent has no tool that changes the calendar or reminders", () => {
  const names = skill.tools.map((t) => t.name).filter((n) => /event|calendar|reminder/.test(n));
  assert.deepEqual(names, [
    "apple_list_reminder_lists", "apple_list_reminders",
    "apple_list_calendars", "apple_list_events", "apple_get_event",
  ]);
});

test("the EventKit helper never saves, completes or removes", () => {
  const source = readFileSync(new URL("../native/eventkit/main.swift", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\.(save|remove|commit)\w*\(|isCompleted\s*=[^=]/);
});

test("listReminders asks for open ones unless told otherwise, and filters by list", async () => {
  const calls = [];
  const run = async (...args) => { calls.push(args); return [reminder(), reminder({ id: "2", list: "Work" })]; };
  const home = await listReminders("Home", false, { run });
  assert.deepEqual(home.map((r) => r.id), ["x-apple-reminder://1"]);
  assert.equal((await listReminders(undefined, true, { run })).length, 2);
  assert.deepEqual(calls, [["reminders", "--open"], ["reminders"]]);
});

test("snapshotReminders keeps the list and completion date", async () => {
  const done = reminder({ completed: true, completionDate: "2026-07-28T14:00:00.000Z" });
  const [r] = await snapshotReminders({ run: async () => [done] });
  assert.equal(r.list, "Home");
  assert.equal(r.completionDate, "2026-07-28T14:00:00.000Z");
});

test("getEvent returns null for an unknown event or another calendar's", async () => {
  assert.equal(await getEvent("x", undefined, { run: async () => ({ event: null }), readConfig }), null);
  const run = async () => ({ event: { uid: "x", calendar: "Birthdays" } });
  assert.equal(await getEvent("x", "Home", { run, readConfig }), null);
  assert.equal((await getEvent("x", "Birthdays", { run, readConfig })).uid, "x");
});

test("getEvent never returns an event from a calendar dash doesn't read", async () => {
  const run = async () => ({ event: { uid: "x", calendar: "Someone else's", description: "private" } });
  assert.equal(await getEvent("x", undefined, { run, readConfig }), null);
  assert.equal(await getEvent("x", "Someone else's", { run, readConfig }), null);
});

test("a missing calendar list is an error, not an empty calendar", async () => {
  const missing = async () => { throw new Error("ENOENT"); };
  await assert.rejects(listEventsRaw(new Date(), new Date(), { run: async () => [], readConfig: missing }), /ENOENT/);
});

test("a calendar's listed name finds its events, whatever its spacing", async () => {
  const [{ name }] = await listCalendars({ run: async () => [{ name: "Team  A " }] });
  assert.equal(name, "Team A");
  const events = [{ calendar: "Team A" }, { calendar: "Home" }];
  assert.equal(filterEvents(events, { calendarName: name }).length, 1);
  assert.equal(filterEvents(events, { calendarName: "Team  A " }).length, 1);
});
