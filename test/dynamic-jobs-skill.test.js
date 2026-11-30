import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Importing must not capture ONEDRIVE_PATH: it's unset here, at import, and only
// pointed at a temp dir afterwards.
delete process.env.ONEDRIVE_PATH;
const resourcesBefore = process.getActiveResourcesInfo();
const { default: skill, readConfig, writeConfig, configPath } = await import("../src/tools/dynamic-jobs/skill.js");
const resourcesAfter = process.getActiveResourcesInfo();

let root;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "dash-dynamic-jobs-"));
  await mkdir(join(root, "dashbook", "dash", "config"), { recursive: true });
  process.env.ONEDRIVE_PATH = root;
});

after(async () => {
  delete process.env.ONEDRIVE_PATH;
  await rm(root, { recursive: true, force: true });
});

test("importing starts no timers or handles", () => {
  assert.deepEqual(resourcesAfter, resourcesBefore);
  assert.equal(skill.name, "dynamic-jobs");
  assert.equal(skill.start, undefined);
});

test("configPath follows ONEDRIVE_PATH at call time, not at import", () => {
  assert.equal(configPath(), `${root}/dashbook/dash/config/JOBS_DYNAMIC.json`);
});

test("readConfig returns no jobs when the file is missing", async () => {
  assert.deepEqual(await readConfig(), { jobs: [] });
});

test("writeConfig and readConfig round-trip", async () => {
  const config = { jobs: [{ id: "abc12345", type: "once", prompt: "Say hi", time: "09:00", date: "2026-01-02" }] };
  await writeConfig(config);
  assert.deepEqual(await readConfig(), config);
  assert.ok((await readFile(configPath(), "utf-8")).endsWith("\n"));
});

test("the handler adds, lists, toggles and removes a job", async () => {
  await writeConfig({ jobs: [] });
  const handle = skill.createHandler();

  const added = JSON.parse(await handle("add_job", {
    type: "recurring", prompt: "Check the weather", time: "08:00", days: ["mon", "fri"],
  }));
  assert.equal(added.success, true);
  assert.equal(added.schedule, "recurring at 08:00 ET on mon, fri");

  const [job] = JSON.parse(await handle("list_jobs", {}));
  assert.equal(job.id, added.id);
  assert.deepEqual(job.days, ["mon", "fri"]);

  assert.deepEqual(JSON.parse(await handle("toggle_job", { id: added.id, enabled: false })), {
    success: true, id: added.id, enabled: false,
  });
  assert.equal(await handle("remove_job", { id: "missing" }), "Job missing not found.");
  assert.deepEqual(JSON.parse(await handle("remove_job", { id: added.id })), { success: true, removed: added.id });
  assert.equal(await handle("list_jobs", {}), "No jobs.");
});
