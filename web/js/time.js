// Clock and calendar-date helpers shared across the dashapp. Pure: no DOM —
// test/web-time.test.js covers them under node.

export const DAY_ORDER = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** "HH:MM" → minutes since midnight. A missing time sorts last (Infinity). */
export function timeToMinutes(t) {
  if (!t) return Infinity;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** Minutes since midnight → "HH:MM" (24h), rounded to the minute. */
export function minutesToTime(min) {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "HH:MM" (24h) → "h:MM AM/PM". */
export function formatTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hh = ((h + 11) % 12) + 1;
  return `${hh}:${String(m).padStart(2, "0")} ${period}`;
}

/** A job's day list → "daily", "weekdays", "weekends" or "mon · wed"; null when empty. */
export function formatDays(days) {
  if (!days || days.length === 0) return null;
  if (days.length === 7) return "daily";
  const sorted = [...days].sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b));
  // weekdays / weekends shortcuts
  const set = new Set(sorted);
  if (set.size === 5 && ["mon","tue","wed","thu","fri"].every((d) => set.has(d))) return "weekdays";
  if (set.size === 2 && set.has("sat") && set.has("sun")) return "weekends";
  return sorted.join(" · ");
}

/** The local calendar date as "YYYY-MM-DD" (today unless a Date is given). */
export function todayLocalISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "YYYY-MM-DD" moved by a number of days, in local time. */
export function isoWithOffset(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
