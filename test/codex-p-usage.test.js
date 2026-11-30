import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Importing must not capture ONEDRIVE_PATH: it's unset here, at import, and only
// pointed at a temp dir afterwards (as in bot.js, which loads .env after this import).
delete process.env.ONEDRIVE_PATH;
const resourcesBefore = process.getActiveResourcesInfo();
const { usageDir, logUsage } = await import("../src/llm/codex-p.js");
const resourcesAfter = process.getActiveResourcesInfo();

let root;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "dash-codex-p-"));
});

after(async () => {
  delete process.env.ONEDRIVE_PATH;
  await rm(root, { recursive: true, force: true });
});

test("importing starts no timers or handles", () => {
  assert.deepEqual(resourcesAfter, resourcesBefore);
});

test("usageDir is null without ONEDRIVE_PATH and logUsage writes nothing", async () => {
  delete process.env.ONEDRIVE_PATH;
  assert.equal(usageDir(), null);
  await logUsage({ ts: "2026-01-02T03:04:05.000Z", source: "test", ok: true });
  assert.deepEqual(await readdir(root), []);
});

test("usageDir follows ONEDRIVE_PATH at call time, not at import", () => {
  process.env.ONEDRIVE_PATH = root;
  assert.equal(usageDir(), join(root, "dashbook", "data", "reports", "codex-p"));
});

test("logUsage appends events to the day's jsonl under the current ONEDRIVE_PATH", async () => {
  process.env.ONEDRIVE_PATH = root;
  const first = { ts: "2026-01-02T03:04:05.000Z", model: "default", source: "test", ms: 5, ok: true };
  const second = { ts: "2026-01-02T09:00:00.000Z", model: "default", source: "test", ms: 7, ok: false, error: "timeout" };
  await logUsage(first);
  await logUsage(second);
  const file = join(root, "dashbook", "data", "reports", "codex-p", "2026-01-02.jsonl");
  const lines = (await readFile(file, "utf-8")).trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines, [first, second]);
});
