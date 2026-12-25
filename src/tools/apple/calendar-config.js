import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Which calendars dash reads, from dashbook/dash/config/CALENDARS.json:
 *   { "calendars": ["Home", "Work"], "titlesOnly": ["Work"] }
 * `titlesOnly` calendars keep only their events' titles and times. The names are
 * personal, so they stay out of this (public) repo. Read on every use: an edit
 * takes effect at the next refresh. Throws when the file is missing or broken.
 */
export async function readCalendarConfig() {
  const path = join(process.env.ONEDRIVE_PATH || "", "dashbook/dash/config/CALENDARS.json");
  const { calendars, titlesOnly = [] } = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(calendars) || !Array.isArray(titlesOnly)) {
    throw new Error("CALENDARS.json: calendars and titlesOnly must be lists of names");
  }
  return { calendars, titlesOnly };
}
