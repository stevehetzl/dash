import { test } from "node:test";
import assert from "node:assert/strict";

// Importing the system-jobs provider (and every job module it pulls in) must not
// read the env, touch files or schedule anything: that all waits for start().
delete process.env.ONEDRIVE_PATH;
const resourcesBefore = process.getActiveResourcesInfo();
const { default: skill } = await import("../src/tools/jobs/skill.js");
const resourcesAfter = process.getActiveResourcesInfo();

test("importing starts no timers or handles", () => {
  assert.deepEqual(resourcesAfter, resourcesBefore);
});

test("jobs only start when start() is called", () => {
  assert.equal(skill.name, "jobs");
  assert.equal(typeof skill.start, "function");
  assert.deepEqual(skill.tools, []);
});
