// The Calendar tab's markup, as pure functions of the event list. No DOM —
// test/web-calendar.test.js covers it under node; web/js/calendar.js puts it on screen.
import { escapeHtml } from "./format.js";

/** "Today", "Tomorrow", or "Mon, Dec 1" for the day an event starts on. */
export function fmtCalDate(iso, now = new Date()) {
  const d = new Date(iso);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const evDate = new Date(d);
  evDate.setHours(0, 0, 0, 0);
  if (evDate.getTime() === today.getTime()) return "Today";
  if (evDate.getTime() === tomorrow.getTime()) return "Tomorrow";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

export function fmtCalTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function fmtCalRange(ev) {
  if (ev.allDay) return "All day";
  return `${fmtCalTime(ev.startDate)} – ${fmtCalTime(ev.endDate)}`;
}

export function calSourceClass(ev) {
  return ev.source === "google" ? "cal-google" : "cal-apple";
}

export function renderCalendarEvent(ev) {
  const loc = ev.location ? `<div class="cal-location">${escapeHtml(ev.location)}</div>` : "";
  return `
    <div class="cal-event ${calSourceClass(ev)}${ev.allDay ? " cal-allday" : ""}">
      <div class="cal-time">${fmtCalRange(ev)}</div>
      <div class="cal-details">
        <div class="cal-summary">${escapeHtml(ev.summary || "(no title)")}</div>
        ${loc}
        <div class="cal-meta">${escapeHtml(ev.calendar)}</div>
      </div>
    </div>
  `;
}

/** "3 events", "1 event", or "" for none. */
export function calendarCountLabel(events) {
  return events.length ? `${events.length} event${events.length === 1 ? "" : "s"}` : "";
}

/** Events grouped under their day label, in the order they came. */
export function groupEventsByDay(events, now = new Date()) {
  const groups = new Map();
  for (const ev of events) {
    const key = fmtCalDate(ev.startDate, now);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ev);
  }
  return groups;
}

/** The whole list's markup; the empty state when there's nothing coming up. */
export function renderCalendarHtml(events, now = new Date()) {
  if (events.length === 0) return `<div class="empty">No upcoming events.</div>`;
  let html = "";
  for (const [day, evs] of groupEventsByDay(events, now)) {
    html += `<div class="cal-day-group">`;
    html += `<div class="cal-day-label">${escapeHtml(day)}</div>`;
    html += evs.map(renderCalendarEvent).join("");
    html += `</div>`;
  }
  return html;
}
