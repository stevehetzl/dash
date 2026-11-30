// ── Calendar ──────────────────────────────────────────
// The next seven days of events. The markup is built in calendar-format.js;
// this module fetches and puts it on screen. setTab (app.js) calls loadCalendar.
import { escapeHtml } from "./format.js";
import { calendarCountLabel, renderCalendarHtml } from "./calendar-format.js";

const calendarListEl = document.getElementById("calendar-list");
const calendarCountEl = document.getElementById("calendar-count");
let calendarLastFetched = 0;

function renderCalendar(events) {
  calendarCountEl.textContent = calendarCountLabel(events);
  calendarListEl.innerHTML = renderCalendarHtml(events);
}

export async function loadCalendar() {
  if (Date.now() - calendarLastFetched < 120_000 && calendarListEl.querySelector(".cal-event")) return;
  const hasExisting = !!calendarListEl.querySelector(".cal-event");
  if (!hasExisting) {
    calendarListEl.innerHTML = `<div class="empty">Loading…</div>`;
  }
  try {
    const res = await fetch("/api/calendar?days=7", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    calendarLastFetched = Date.now();
    renderCalendar(data.events || []);
  } catch (err) {
    if (!hasExisting) {
      calendarListEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
    }
  }
}
