// Apple Calendar, read-only, through EventKit (see eventkit.js).
import { runEventKit } from "./eventkit.js";
import { isDefaultCalendar, selectEvents, sanitizeEvent } from "./calendar-events.js";

/** Every event of Steve's calendars in a date range, recurring ones expanded. */
export async function listEventsRaw(rangeStart, rangeEnd, { run = runEventKit } = {}) {
  return selectEvents(await run("events", rangeStart.toISOString(), rangeEnd.toISOString()));
}

export async function listCalendars({ run = runEventKit } = {}) {
  return run("calendars");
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
  return calendarName ? events.filter((e) => e.calendar === calendarName) : events;
}

export async function getEvent(eventUid, calendarName, { run = runEventKit } = {}) {
  const { event } = await run("event", eventUid);
  if (!event || !isDefaultCalendar(event.calendar) || (calendarName && event.calendar !== calendarName)) return null;
  return sanitizeEvent(event);
}
