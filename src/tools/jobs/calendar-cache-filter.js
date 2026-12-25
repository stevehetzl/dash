import { tidyName } from "../apple/calendar-events.js";

/**
 * Filter calendar events by source, calendar name and date range.
 * Pure: no cache, file or calendar state — `getCachedEvents` passes its cache in.
 *
 * An event is kept when it overlaps [startDate, endDate]: it ends (or, with no
 * end, starts) at or after startDate, and starts at or before endDate.
 * Returns the input array itself when no filter is given.
 */
export function filterEvents(events, { startDate, endDate, calendarName, source } = {}) {
  if (source) {
    events = events.filter((e) => e.source === source);
  }
  if (calendarName) {
    events = events.filter((e) => tidyName(e.calendar) === tidyName(calendarName));
  }
  if (startDate) {
    const start = new Date(startDate);
    events = events.filter((e) => new Date(e.endDate || e.startDate) >= start);
  }
  if (endDate) {
    const end = new Date(endDate);
    events = events.filter((e) => new Date(e.startDate) <= end);
  }

  return events;
}
