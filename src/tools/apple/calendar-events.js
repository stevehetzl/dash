// Pure helpers for the events the EventKit helper returns, unit-tested in
// test/calendar-events.test.js.

const DEFAULT_CALENDARS = [
  "shetzel84@gmail.com",
  "Family (Cameron\u2019s schedule) ",
  "US Holidays",
  "Birthdays",
  "Calendar",
];

// Work calendars: only summary + dates are kept — no location, description or link
const SANITIZED_CALENDARS = ["Calendar"];

/** Whether dash reads this calendar at all. */
export function isDefaultCalendar(name) {
  return DEFAULT_CALENDARS.includes(name);
}

/** Strip the sensitive fields from a work calendar's event. */
export function sanitizeEvent(event) {
  if (!SANITIZED_CALENDARS.includes(event.calendar)) return event;
  return { ...event, location: null, description: null, url: null };
}

/**
 * The helper's events as cache events: Steve's calendars only, one of each
 * (two calendars can share a name, like Birthdays, and hold the same event),
 * without descriptions or links, in start order.
 */
export function selectEvents(events) {
  const seen = new Set();
  const selected = [];
  for (const e of events) {
    if (!isDefaultCalendar(e.calendar) || !e.startDate || !e.endDate) continue;
    const key = `${e.calendar}|${e.summary}|${e.startDate}|${e.endDate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const { uid, summary, startDate, endDate, location, allDay, calendar, recurring } = sanitizeEvent(e);
    selected.push({
      uid, summary, startDate, endDate, location, allDay, calendar, source: "apple",
      ...(recurring ? { recurring: true } : {}),
    });
  }
  return selected.sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
}
