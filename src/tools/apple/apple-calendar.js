// Apple Calendar, read-only, through EventKit (see eventkit.js).
import { runEventKit } from "./eventkit.js";
import { readCalendarConfig } from "./calendar-config.js";
import { isReadCalendar, selectEvents, sanitizeEvent, tidyName } from "./calendar-events.js";

/** Every event of the configured calendars in a date range, recurring ones expanded. */
export async function listEventsRaw(rangeStart, rangeEnd, { run = runEventKit, readConfig = readCalendarConfig } = {}) {
  const config = await readConfig();
  return selectEvents(await run("events", rangeStart.toISOString(), rangeEnd.toISOString()), config);
}

export async function listCalendars({ run = runEventKit } = {}) {
  return (await run("calendars")).map((c) => ({ ...c, name: tidyName(c.name) }));
}

export async function listEvents(calendarName, startDate, endDate) {
  // Lazy import to avoid circular dependency with calendar-cache
  const { getCachedEvents, loadCalendarSnapshot } = await import("../jobs/calendar-cache.js");

  // Use the unified cache if it's been populated (in-process, or the bot's
  // on-disk snapshot when running via tools.js) — returns events from all sources
  if (loadCalendarSnapshot()) {
    return getCachedEvents({
      startDate,
      endDate,
      calendarName,
    });
  }

  // Fallback: direct query if cache hasn't warmed yet
  const rangeStart = new Date(startDate || Date.now());
  const rangeEnd = new Date(endDate || Date.now() + 7 * 86400000);
  const events = await listEventsRaw(rangeStart, rangeEnd);
  return calendarName ? events.filter((e) => tidyName(e.calendar) === tidyName(calendarName)) : events;
}

export async function getEvent(eventUid, calendarName, { run = runEventKit, readConfig = readCalendarConfig } = {}) {
  const config = await readConfig();
  const { event } = await run("event", eventUid);
  if (!event || !isReadCalendar(event.calendar, config) || (calendarName && tidyName(event.calendar) !== tidyName(calendarName))) return null;
  return sanitizeEvent(event, config);
}
