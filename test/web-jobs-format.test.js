import { test } from "node:test";
import assert from "node:assert/strict";
import {
  renderJob, jobsCountLabel, visibleJobsSorted, typeChangeFields, daysFromSelection, newJobPayload,
} from "../web/js/jobs-format.js";

test("jobsCountLabel pluralizes and is empty for none", () => {
  assert.equal(jobsCountLabel(0), "");
  assert.equal(jobsCountLabel(1), "1 job");
  assert.equal(jobsCountLabel(3), "3 jobs");
});

test("visibleJobsSorted drops disabled jobs only when asked, earliest first, untimed last", () => {
  const jobs = [
    { id: "a", time: "18:00" },
    { id: "b", time: "07:30", enabled: false },
    { id: "c" },
    { id: "d", time: "09:05" },
  ];
  assert.deepEqual(visibleJobsSorted(jobs, false).map((j) => j.id), ["b", "d", "a", "c"]);
  assert.deepEqual(visibleJobsSorted(jobs, true).map((j) => j.id), ["d", "a", "c"]);
  assert.deepEqual(jobs.map((j) => j.id), ["a", "b", "c", "d"], "input left alone");
});

test("renderJob shows the schedule tag for each type and the on/off state", () => {
  const recurring = renderJob({ id: "r", type: "recurring", time: "07:05", days: ["mon", "tue", "wed", "thu", "fri"] });
  assert.match(recurring, /data-field="days" data-job-id="r">weekdays</);
  assert.match(recurring, /7:05 AM/);
  assert.match(recurring, /class="job" data-id="r"/);
  assert.match(recurring, /checked/);

  assert.match(renderJob({ id: "e", type: "recurring", time: "07:00" }), />daily</);
  assert.match(renderJob({ id: "o", type: "once", date: "2026-12-01" }), /data-field="date" data-job-id="o">2026-12-01</);

  const monthly = renderJob({ id: "m", type: "monthly", day_of_month: 15, enabled: false });
  assert.match(monthly, />day 15</);
  assert.match(monthly, /class="job disabled"/);
  assert.match(monthly, /title="Enable job"/);
});

test("renderJob leaves the prompt out of the markup", () => {
  assert.doesNotMatch(renderJob({ id: "x", type: "once", prompt: "<b>hi</b>" }), /<b>hi/);
});

test("typeChangeFields clears the schedule fields the new type doesn't use", () => {
  assert.deepEqual(typeChangeFields("recurring"), { type: "recurring", date: null, day_of_month: null });
  assert.deepEqual(typeChangeFields("once"), { type: "once", days: null, day_of_month: null });
  assert.deepEqual(typeChangeFields("monthly"), { type: "monthly", days: null, date: null });
});

test("daysFromSelection stores all seven days as daily", () => {
  assert.deepEqual(daysFromSelection(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]), []);
  assert.deepEqual(daysFromSelection(["sat", "sun"]), ["sat", "sun"]);
  assert.deepEqual(daysFromSelection([]), []);
});

test("newJobPayload needs a time and a prompt", () => {
  assert.equal(newJobPayload({ type: "recurring", time: "", prompt: "x" }), null);
  assert.equal(newJobPayload({ type: "recurring", time: "08:00", prompt: "" }), null);
});

test("newJobPayload sends days only when some, not all, are ticked", () => {
  const base = { type: "recurring", time: "08:00", prompt: "Weather" };
  assert.deepEqual(newJobPayload(base), { type: "recurring", time: "08:00", prompt: "Weather" });
  assert.deepEqual(newJobPayload({ ...base, days: ["mon"] }), { ...base, days: ["mon"] });
  assert.deepEqual(
    newJobPayload({ ...base, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }),
    base,
  );
});

test("newJobPayload needs a date for once and a day for monthly", () => {
  const once = { type: "once", time: "08:00", prompt: "p" };
  assert.equal(newJobPayload(once), null);
  assert.deepEqual(newJobPayload({ ...once, date: "2026-12-24" }), { ...once, date: "2026-12-24" });

  const monthly = { type: "monthly", time: "08:00", prompt: "p" };
  assert.equal(newJobPayload({ ...monthly, dayOfMonth: "" }), null);
  assert.deepEqual(newJobPayload({ ...monthly, dayOfMonth: "12" }), { ...monthly, day_of_month: 12 });
});
