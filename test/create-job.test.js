import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createJob } from "../src/tools/jobs/create-job.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Let pending promise callbacks (the job's await/finally) run.
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

// A fn whose runs stay "in progress" until the test finishes them.
function controllableFn() {
  const pending = [];
  const fn = mock.fn(() => new Promise((resolve) => pending.push(resolve)));
  const finishAll = () => pending.splice(0).forEach((resolve) => resolve());
  return { fn, finishAll };
}

let stop;

beforeEach((t) => {
  // createJob logs its schedule (and failures); keep the test output clean.
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  mock.timers.enable({ apis: ["setInterval", "Date"], now: new Date("2026-01-15T12:00:00Z") });
  stop = undefined;
});

afterEach(() => {
  stop?.();
  mock.timers.reset();
});

test("runs fn once per interval", async () => {
  const fn = mock.fn(async () => {});
  stop = createJob({ name: "tick", interval: 5 * MINUTE, fn });

  assert.equal(fn.mock.callCount(), 0);
  mock.timers.tick(5 * MINUTE - 1);
  assert.equal(fn.mock.callCount(), 0);
  mock.timers.tick(1);
  assert.equal(fn.mock.callCount(), 1);
  mock.timers.tick(10 * MINUTE);
  assert.equal(fn.mock.callCount(), 3);
});

test("does not run on start by default", () => {
  const fn = mock.fn(async () => {});
  stop = createJob({ name: "lazy", interval: MINUTE, fn });
  assert.equal(fn.mock.callCount(), 0);
});

test("runOnStart runs fn immediately, then on the interval", () => {
  const fn = mock.fn(async () => {});
  stop = createJob({ name: "eager", interval: MINUTE, fn, runOnStart: true });

  assert.equal(fn.mock.callCount(), 1);
  mock.timers.tick(MINUTE);
  assert.equal(fn.mock.callCount(), 2);
});

test("the returned stop() ends the schedule", () => {
  const fn = mock.fn(async () => {});
  const stopJob = createJob({ name: "stoppable", interval: MINUTE, fn });

  mock.timers.tick(MINUTE);
  assert.equal(fn.mock.callCount(), 1);
  stopJob();
  mock.timers.tick(10 * MINUTE);
  assert.equal(fn.mock.callCount(), 1);
});

test("sequential: a run doesn't start while the previous one is still going", async () => {
  const { fn, finishAll } = controllableFn();
  stop = createJob({ name: "seq", interval: MINUTE, fn, runOnStart: true, sequential: true });

  assert.equal(fn.mock.callCount(), 1);
  mock.timers.tick(MINUTE);
  mock.timers.tick(MINUTE);
  assert.equal(fn.mock.callCount(), 1, "ticks during a run are skipped");

  finishAll();
  await flush();
  mock.timers.tick(MINUTE);
  assert.equal(fn.mock.callCount(), 2, "the next tick after the run finishes starts a new run");
});

test("without sequential, runs may overlap", () => {
  const { fn, finishAll } = controllableFn();
  stop = createJob({ name: "overlap", interval: MINUTE, fn, runOnStart: true });

  mock.timers.tick(MINUTE);
  mock.timers.tick(MINUTE);
  assert.equal(fn.mock.callCount(), 3);
  finishAll();
});

test("activeHours: runs only inside the window, in its time zone", () => {
  // 12:00Z on Jan 15 is 07:00 in New York (EST, UTC-5).
  const fn = mock.fn(async () => {});
  const ranAtNyHour = [];
  fn.mock.mockImplementation(async () => {
    const ny = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
    ranAtNyHour.push(ny.getHours());
  });
  stop = createJob({
    name: "daytime",
    interval: HOUR,
    fn,
    runOnStart: true,
    activeHours: { start: 9, end: 17, timezone: "America/New_York" },
  });

  assert.equal(fn.mock.callCount(), 0, "07:00 is before the window");
  // One hour at a time: a single long tick() moves the mocked clock to its end
  // before firing the callbacks, so every run would see the same time.
  for (let h = 0; h < 24; h++) mock.timers.tick(HOUR);
  // Hourly ticks land on 08:00 .. 07:00 the next day; only 09..16 are inside.
  assert.deepEqual(ranAtNyHour, [9, 10, 11, 12, 13, 14, 15, 16]);
});

test("activeHours: the start hour is inclusive, the end hour exclusive", () => {
  const fn = mock.fn(async () => {});
  const activeHours = { start: 9, end: 17, timezone: "America/New_York" };

  mock.timers.setTime(new Date("2026-01-15T14:00:00Z").getTime()); // 09:00 ET
  const stopAtStart = createJob({ name: "start", interval: HOUR, fn, runOnStart: true, activeHours });
  stopAtStart();
  assert.equal(fn.mock.callCount(), 1);

  mock.timers.setTime(new Date("2026-01-15T22:00:00Z").getTime()); // 17:00 ET
  const stopAtEnd = createJob({ name: "end", interval: HOUR, fn, runOnStart: true, activeHours });
  stopAtEnd();
  assert.equal(fn.mock.callCount(), 1);
});

test("a failing run is logged and doesn't stop the schedule", async () => {
  const err = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
  const fn = mock.fn(async () => { throw err; });
  stop = createJob({ name: "flaky", interval: MINUTE, fn, sequential: true });

  mock.timers.tick(MINUTE);
  await flush();
  assert.equal(console.error.mock.callCount(), 1);
  assert.match(console.error.mock.calls[0].arguments.join(" "), /flaky.*socket hang up \[ECONNRESET\]/);

  mock.timers.tick(MINUTE);
  assert.equal(fn.mock.callCount(), 2);
});
