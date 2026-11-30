// The day chart the Planner and Review tabs share: segments on a track plus
// the cascaded labels around it. web/js/planner.js draws it with drag handles,
// web/js/planner-review.js without.
import { escapeHtml, attrEscape } from "./format.js";
import { timeToMinutes } from "./time.js";
import { fmtTimelineClock, vizTickLabels } from "./planner-format.js";

const TIMELINE_VIZ_COLORS = ["var(--accent)", "var(--green)", "var(--amber)", "var(--purple)"];
// Must match the vertical track/label-column height (102rem) in styles.css.
const TIMELINE_VIZ_VERTICAL_TRACK_PX = 1632;
const TIMELINE_VIZ_LABEL_MIN_GAP_PX = 44;

/**
 * Draw the day chart — segments on the track plus the cascaded labels around
 * it. Shared by the planner and the Review tab: `interactive` is what adds the
 * planner's drag affordances, so Review renders the identical chart with no
 * handles and no drag classes.
 */
export function renderDayViz({ blocks, orientation, range, els, interactive }) {
  const vertical = orientation === "vertical";
  const sorted = [...blocks].sort((a, b) => a.start.localeCompare(b.start));
  const spanMin = range.end - range.start;
  const pct = (min) => ((Math.min(Math.max(min, range.start), range.end) - range.start) / spanMin) * 100;

  renderVizTicks(els.ticksEl, range);

  els.trackEl.innerHTML = sorted.map((b, i) => {
    const startMin = timeToMinutes(b.start);
    const endMin = Math.max(timeToMinutes(b.end), startMin + 1);
    if (endMin <= range.start || startMin >= range.end) return "";
    const from = pct(startMin);
    const span = Math.max(pct(endMin) - from, 0.3);
    const color = TIMELINE_VIZ_COLORS[i % TIMELINE_VIZ_COLORS.length];
    const title = b.title || "Untitled";
    const posStyle = vertical ? `top:${from}%;height:${span}%` : `left:${from}%;width:${span}%`;
    // Calendar-owned blocks aren't draggable — the next sync would undo it.
    const manual = interactive && b.source !== "calendar";
    const hint = manual ? " · drag to move · drag an edge to resize" : b.source === "calendar" ? " · from calendar" : "";
    const handles = manual
      ? `<span class="timeline-viz-handle" data-edge="start"></span><span class="timeline-viz-handle" data-edge="end"></span>`
      : "";
    return `<div class="timeline-viz-segment${manual ? " draggable" : ""}"${manual ? ' data-manual="1"' : ""} data-block-id="${attrEscape(b.id)}" style="${posStyle};background:${color}" title="${attrEscape(`${title} · ${fmtTimelineClock(b.start)}–${fmtTimelineClock(b.end)}${hint}`)}">${handles}</div>`;
  }).join("");

  const aboveHtml = [];
  const belowHtml = [];

  if (vertical) {
    // Dense clusters (several blocks close in time) would otherwise overlap
    // when placed at their exact time position, so the label boxes get
    // cascaded apart while a separate dot + riser line keeps the true time
    // marked on the track.
    const items = [];
    sorted.forEach((b, i) => {
      const startMin = timeToMinutes(b.start);
      const endMin = Math.max(timeToMinutes(b.end), startMin + 1);
      if (endMin <= range.start || startMin >= range.end) return;
      const anchorPct = (pct(startMin) + pct(endMin)) / 2;
      items.push({ b, anchorPct, color: TIMELINE_VIZ_COLORS[i % TIMELINE_VIZ_COLORS.length] });
    });
    let cursorPx = -Infinity;
    items.forEach(({ b, anchorPct, color }) => {
      const anchorPx = (anchorPct / 100) * TIMELINE_VIZ_VERTICAL_TRACK_PX;
      const displayPx = Math.max(anchorPx, cursorPx + TIMELINE_VIZ_LABEL_MIN_GAP_PX);
      cursorPx = displayPx;
      const displayPct = (displayPx / TIMELINE_VIZ_VERTICAL_TRACK_PX) * 100;
      const textGroup = `<span class="timeline-viz-label-text"><span class="timeline-viz-label-box">${escapeHtml(b.title || "Untitled")}</span><span class="timeline-viz-label-time">${escapeHtml(fmtTimelineClock(b.start))}–${escapeHtml(fmtTimelineClock(b.end))}</span></span>`;
      const stub = `<span class="timeline-viz-connector" style="background:${color}"></span>`;
      aboveHtml.push(`<div class="timeline-viz-anchor-dot" style="top:${anchorPct}%;background:${color}"></div>`);
      const riserTop = Math.min(anchorPct, displayPct);
      const riserHeight = Math.abs(displayPct - anchorPct);
      if (riserHeight > 0.05) {
        aboveHtml.push(`<div class="timeline-viz-riser" style="top:${riserTop}%;height:${riserHeight}%;background:${color}"></div>`);
      }
      aboveHtml.push(`<div class="timeline-viz-label" data-block-id="${attrEscape(b.id)}" style="top:${displayPct}%">${stub}${textGroup}</div>`);
    });
  } else {
    sorted.forEach((b, i) => {
      const startMin = timeToMinutes(b.start);
      const endMin = Math.max(timeToMinutes(b.end), startMin + 1);
      if (endMin <= range.start || startMin >= range.end) return;
      const center = (pct(startMin) + pct(endMin)) / 2;
      const color = TIMELINE_VIZ_COLORS[i % TIMELINE_VIZ_COLORS.length];
      const textGroup = `<span class="timeline-viz-label-text"><span class="timeline-viz-label-box">${escapeHtml(b.title || "Untitled")}</span><span class="timeline-viz-label-time">${escapeHtml(fmtTimelineClock(b.start))}–${escapeHtml(fmtTimelineClock(b.end))}</span></span>`;
      const connector = `<span class="timeline-viz-connector" style="background:${color}"></span>`;
      const dot = `<span class="timeline-viz-dot" style="background:${color}"></span>`;
      const html = i % 2 === 0
        ? `<div class="timeline-viz-label" data-block-id="${attrEscape(b.id)}" style="left:${center}%">${textGroup}${connector}${dot}</div>`
        : `<div class="timeline-viz-label" data-block-id="${attrEscape(b.id)}" style="left:${center}%">${dot}${connector}${textGroup}</div>`;
      (i % 2 === 0 ? aboveHtml : belowHtml).push(html);
    });
  }
  els.aboveEl.innerHTML = aboveHtml.join("");
  els.belowEl.innerHTML = vertical ? "" : belowHtml.join("");
}

function renderVizTicks(ticksEl, range) {
  if (!ticksEl) return;
  ticksEl.innerHTML = vizTickLabels(range).map((l) => `<span>${l}</span>`).join("");
}
