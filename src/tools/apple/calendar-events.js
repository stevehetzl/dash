// Pure helpers for the events the EventKit helper returns, unit-tested in
// test/calendar-events.test.js. `config` is what readCalendarConfig returns.

// Calendar names often carry stray or doubled spaces that Calendar.app doesn't show.
export const tidyName = (name) => String(name ?? "").replace(/\s+/g, " ").trim();
const includesName = (names, name) => names.some((n) => tidyName(n) === tidyName(name));

/** Whether dash reads this calendar at all. */
export function isReadCalendar(name, config) {
  return includesName(config.calendars, name);
}

/** Strip the sensitive fields from the event of a titles-only calendar. */
export function sanitizeEvent(event, config) {
  if (!includesName(config.titlesOnly, event.calendar)) return event;
  return { ...event, location: null, description: null, url: null };
}

/**
 * The helper's events as cache events: the configured calendars only, one of
 * each (two calendars can share a name, like Birthdays, and hold the same
 * event), without descriptions or links, in start order.
 */
export function selectEvents(events, config) {
  const seen = new Set();
  const selected = [];
  for (const e of events) {
    if (!isReadCalendar(e.calendar, config) || !e.startDate || !e.endDate) continue;
    const calendar = tidyName(e.calendar);
    const key = `${calendar}|${e.summary}|${e.startDate}|${e.endDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const { uid, summary, startDate, endDate, location, allDay, recurring } = sanitizeEvent(e, config);
    selected.push({
      uid, summary, startDate, endDate, location, allDay, calendar, source: "apple",
      ...(recurring ? { recurring: true } : {}),
    });
  }
  return selected.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
}
