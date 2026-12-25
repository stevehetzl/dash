import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);

// Built by scripts/build-eventkit.sh (`npm run deps:install` runs it).
const HELPER = fileURLToPath(new URL("../../../data/dash-eventkit.app/Contents/MacOS/dash-eventkit", import.meta.url));

/**
 * Run the read-only EventKit helper (native/eventkit/main.swift) and parse its
 * JSON. It reads the calendar and reminders stores directly, so neither
 * Calendar.app nor Reminders.app is opened. It has no command that writes.
 */
export async function runEventKit(...args) {
  try {
    const { stdout } = await exec(HELPER, args, { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch (err) {
    if (err.code === "ENOENT") {
      throw new Error("dash-eventkit isn't built: run sh scripts/build-eventkit.sh", { cause: err });
    }
    const stderr = (err.stderr || "").trim();
    if (stderr) throw new Error(`dash-eventkit failed: ${stderr}`, { cause: err });
    throw err;
  }
}
