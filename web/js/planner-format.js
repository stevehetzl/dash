// The Planner and Review tabs' pure helpers: labels, the chart's time window,
// the drag arithmetic, tick labels and the weather glyph choice. No DOM —
// test/web-planner-format.test.js covers them under node; web/js/planner.js,
// planner-viz.js and planner-review.js put them on screen.
import { clampNum } from "./format.js";
import { timeToMinutes } from "./time.js";

/** A block's length as "45m", "2h" or "1h 30m"; an end before the start wraps past midnight. */
export function timelineDurationLabel(start, end) {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let mins = (eh * 60 + em) - (sh * 60 + sm);
  if (mins < 0) mins += 24 * 60;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** "HH:MM" as a short clock: "9a", "12p", "1:30p". */
export function fmtTimelineClock(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h < 12 ? "a" : "p";
  let h12 = h % 12;
  if (h12 === 0) h12 = 12;
  return m === 0 ? `${h12}${period}` : `${h12}:${String(m).padStart(2, "0")}${period}`;
}

/** Minutes since midnight as a short clock, like fmtTimelineClock. */
export function fmtTimelineClockMin(min) {
  const h = Math.floor(min / 60) % 24;
  const m = Math.round(min) % 60;
  return fmtTimelineClock(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
}

// The visual is a window onto the blocks actually scheduled that day, not the
// full 24h — it grows/shrinks to fit the earliest start and latest end
// (rounded out to the hour), falling back to a default workday window when
// there are no blocks. The editor below still accepts any time.
export const TIMELINE_VIZ_DEFAULT_START_MIN = 5 * 60;
export const TIMELINE_VIZ_DEFAULT_END_MIN = 21 * 60;
const TIMELINE_VIZ_MIN_SPAN_MIN = 3 * 60;
// Breathing room kept at both ends of the chart, before hour snapping.
const TIMELINE_VIZ_EDGE_PAD_MIN = 15;

/** The chart's { start, end } window, in minutes since midnight, for a day's blocks. */
export function computeTimelineVizRange(blocks) {
  if (!blocks.length) {
    return { start: TIMELINE_VIZ_DEFAULT_START_MIN, end: TIMELINE_VIZ_DEFAULT_END_MIN };
  }
  let min = Infinity;
  let max = -Infinity;
  blocks.forEach((b) => {
    const s = timeToMinutes(b.start);
    const e = Math.max(timeToMinutes(b.end), s + 1);
    if (s < min) min = s;
    if (e > max) max = e;
  });
  // Pad before snapping to the hour so the first and last block are never flush
  // against the edge. That margin is what gives drags room to move a block
  // outward — earned statically here rather than by expanding on pointerdown,
  // which made the whole chart jump the moment you touched a block.
  let start = Math.floor((min - TIMELINE_VIZ_EDGE_PAD_MIN) / 60) * 60;
  let end = Math.ceil((max + TIMELINE_VIZ_EDGE_PAD_MIN) / 60) * 60;
  if (end - start < TIMELINE_VIZ_MIN_SPAN_MIN) {
    const extra = TIMELINE_VIZ_MIN_SPAN_MIN - (end - start);
    start -= Math.ceil(extra / 2);
    end += Math.floor(extra / 2);
  }
  start = Math.max(start, 0);
  end = Math.min(end, 24 * 60);
  return { start, end };
}

const TIMELINE_VIZ_TICK_COUNT = 5;

/** The labels under the chart: five evenly spaced clock times across the window. */
export function vizTickLabels(range) {
  const labels = [];
  for (let i = 0; i < TIMELINE_VIZ_TICK_COUNT; i++) {
    const min = range.start + ((range.end - range.start) * i) / (TIMELINE_VIZ_TICK_COUNT - 1);
    labels.push(fmtTimelineClockMin(min));
  }
  return labels;
}

const TIMELINE_DRAG_SNAP_MIN = 5;
const TIMELINE_DRAG_MIN_DURATION = 5;

export function snapDragMinutes(min) {
  return Math.round(min / TIMELINE_DRAG_SNAP_MIN) * TIMELINE_DRAG_SNAP_MIN;
}

/**
 * Where a dragged block lands: `mode` is "move", "resize-start" or
 * "resize-end"; `delta` is how far the pointer moved, in minutes. Snaps to 5
 * minutes, stays inside the window and keeps at least 5 minutes long.
 * Returns { start, end } in minutes.
 */
export function dragBlockMinutes({ mode, origStart, origEnd, delta, winStart, winEnd }) {
  let start = origStart;
  let end = origEnd;
  if (mode === "move") {
    const duration = end - start;
    start = clampNum(snapDragMinutes(origStart + delta), winStart, winEnd - duration);
    end = start + duration;
  } else if (mode === "resize-start") {
    start = clampNum(snapDragMinutes(origStart + delta), winStart, end - TIMELINE_DRAG_MIN_DURATION);
  } else {
    end = clampNum(snapDragMinutes(origEnd + delta), start + TIMELINE_DRAG_MIN_DURATION, winEnd);
  }
  return { start, end };
}

// Drawn rather than typed: the ↕/↔ characters fall back to a system font on
// iOS that draws them small and low in the em box, so they never matched the
// desktop glyph. An SVG is the same size and position everywhere.
const ORIENTATION_SVG = {
  vertical: '<path d="M12 4.5v15M8.5 8 12 4.5 15.5 8M8.5 16 12 19.5 15.5 16"/>',
  horizontal: '<path d="M4.5 12h15M8 8.5 4.5 12 8 15.5M16 8.5 19.5 12 16 15.5"/>',
};

export function orientationToggleHtml(orientation) {
  // The button offers the orientation you aren't in.
  const next = orientation === "horizontal" ? "vertical" : "horizontal";
  const word = next === "vertical" ? "Vertical" : "Horizontal";
  return `<svg class="btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ORIENTATION_SVG[next]}</svg><span class="btn-label">${word}</span>`;
}

/** A bank category ("FOOD_AND_DRINK") as "food and drink". */
export function fmtExpenseCategory(cat) {
  if (!cat) return "";
  return cat.replace(/_/g, " ").toLowerCase();
}

// Prefer the OpenWeather icon code; older CSV rows predate that column, so fall
// back to reading the conditions text.
export function weatherGlyphType({ icon, conditions }) {
  const byCode = { "01": "sun", "02": "partly", "03": "cloud", "04": "cloud", "09": "rain", 10: "rain", 11: "storm", 13: "snow", 50: "fog" }[
    String(icon || "").slice(0, 2)
  ];
  const text = String(conditions || "").toLowerCase();
  const byText =
    /thunder|storm/.test(text) ? "storm" :
    /snow|sleet|ice/.test(text) ? "snow" :
    /rain|drizzle|shower/.test(text) ? "rain" :
    /mist|fog|haze|smoke/.test(text) ? "fog" :
    /few clouds|scattered|partly/.test(text) ? "partly" :
    /cloud|overcast/.test(text) ? "cloud" :
    /clear|sun/.test(text) ? "sun" : "cloud";
  return byCode || byText;
}
