// Pure helpers for turning the rows the recurring-events JXA script returns
// into cache events. No osascript here, so this is unit-tested.

/** ISO string for a valid date value (Date or parseable string), else null. */
export function toIsoOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Turn the recurring-fetch script's rows into events for one calendar.
 * A row whose start or end is missing or not a date is skipped and counted
 * rather than failing the whole calendar.
 *
 * @param {Array<object>} rows  rows from the JXA script
 * @param {string} calendar     calendar name to stamp on each event
 * @returns {{ events: object[], skipped: number }}
 */
export function recurringRowsToEvents(rows, calendar) {
  const events = [];
  let skipped = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const startDate = toIsoOrNull(row?.startDate);
    const endDate = toIsoOrNull(row?.endDate);
    if (!startDate || !endDate) {
      skipped++;
      continue;
    }
    events.push({
      uid: row.uid,
      summary: row.summary,
      startDate,
      endDate,
      location: row.location || null,
      allDay: row.allDay,
      recurrence: row.recurrence,
      calendar,
      excludedDates: (Array.isArray(row.excludedDates) ? row.excludedDates : [])
        .map(toIsoOrNull)
        .filter(Boolean),
    });
  }
  return { events, skipped };
}
