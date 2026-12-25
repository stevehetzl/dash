import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runEventKit } from "./eventkit.js";

const exec = promisify(execFile);

const TIMEOUT = 30000;

/**
 * Run a JXA (JavaScript for Automation) script via osascript.
 */
async function runJxa(script, timeout = TIMEOUT) {
  try {
    const { stdout } = await exec("osascript", ["-l", "JavaScript", "-e", script], {
      timeout,
    });
    return stdout.trim();
  } catch (err) {
    if (err.killed) {
      throw new Error(`osascript timed out after ${timeout / 1000}s (killed by ${err.signal})`, { cause: err });
    }
    const stderr = (err.stderr || "").trim();
    if (stderr) {
      const wrapped = new Error(`osascript failed: ${stderr}`);
      wrapped.cause = err;
      throw wrapped;
    }
    throw err;
  }
}

// ── Notes ────────────────────────────────────────────────

export async function listNoteFolders() {
  const raw = await runJxa(`
    const app = Application("Notes");
    const folders = app.folders();
    JSON.stringify(folders.map(f => ({
      name: f.name(),
      count: f.notes.length
    })));
  `);
  return JSON.parse(raw);
}

export async function listNotes(folderName) {
  const folderFilter = folderName
    ? `app.folders.byName(${JSON.stringify(folderName)}).notes()`
    : `app.notes()`;

  const raw = await runJxa(`
    const app = Application("Notes");
    const notes = ${folderFilter};
    JSON.stringify(notes.slice(0, 50).map(n => ({
      id: n.id(),
      name: n.name(),
      modificationDate: n.modificationDate().toISOString(),
      folder: n.container().name()
    })));
  `);
  return JSON.parse(raw);
}

export async function readNote(noteId) {
  const raw = await runJxa(`
    const app = Application("Notes");
    const note = app.notes.byId(${JSON.stringify(noteId)});
    JSON.stringify({
      name: note.name(),
      folder: note.container().name(),
      modificationDate: note.modificationDate().toISOString(),
      body: note.plaintext()
    });
  `);
  return JSON.parse(raw);
}

export async function createNote(title, body, folderName) {
  const raw = await runJxa(`
    const app = Application("Notes");
    const folder = ${folderName ? `app.folders.byName(${JSON.stringify(folderName)})` : `app.defaultAccount().defaultFolder()`};
    const note = app.Note({
      name: ${JSON.stringify(title)},
      body: ${JSON.stringify(body || "")}
    });
    folder.notes.push(note);
    JSON.stringify({ id: note.id(), name: note.name(), folder: folder.name() });
  `);
  return JSON.parse(raw);
}

export async function searchNotes(query) {
  const raw = await runJxa(`
    const app = Application("Notes");
    const notes = app.notes().filter(n => {
      const q = ${JSON.stringify(query.toLowerCase())};
      return n.name().toLowerCase().includes(q) ||
             n.plaintext().toLowerCase().includes(q);
    });
    JSON.stringify(notes.slice(0, 20).map(n => ({
      id: n.id(),
      name: n.name(),
      folder: n.container().name(),
      snippet: n.plaintext().substring(0, 200)
    })));
  `);
  return JSON.parse(raw);
}

// ── Reminders ────────────────────────────────────────────
// Read-only, through EventKit (see eventkit.js): Reminders.app is never opened.

const MAX_REMINDERS = 500;

export async function listReminderLists({ run = runEventKit } = {}) {
  return run("lists");
}

export async function listReminders(listName, showCompleted = false, { run = runEventKit } = {}) {
  const reminders = await run("reminders", ...(showCompleted ? [] : ["--open"]));
  return reminders
    .filter((r) => !listName || r.list === listName)
    .slice(0, MAX_REMINDERS)
    .map(({ id, name, completed, dueDate, priority, body }) => ({ id, name, completed, dueDate, priority, body }));
}

/**
 * Every reminder in every list, open and completed, with the fields the daily
 * task history needs — list name and completion date, which listReminders drops.
 */
export async function snapshotReminders({ run = runEventKit } = {}) {
  const reminders = await run("reminders");
  return reminders.map(({ id, name, list, completed, completionDate, dueDate, priority }) =>
    ({ id, name, list, completed, completionDate, dueDate, priority }));
}
