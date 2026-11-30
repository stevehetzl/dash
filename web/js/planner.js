// The Planner tab: the day's timeline (an editor list plus the day chart),
// dragging blocks in the chart, copying a day and syncing from the calendar.
// setTab in web/js/nav.js calls loadTimeline the first time the tab opens.
import { escapeHtml, attrEscape } from "./format.js";
import { timeToMinutes, minutesToTime, todayLocalISO, isoWithOffset } from "./time.js";
import {
  TIMELINE_VIZ_DEFAULT_START_MIN, TIMELINE_VIZ_DEFAULT_END_MIN, computeTimelineVizRange, dragBlockMinutes,
  fmtTimelineClock, orientationToggleHtml, timelineDurationLabel,
} from "./planner-format.js";
import { renderDayViz } from "./planner-viz.js";

const timelineListEl = document.getElementById("timeline-list");
const timelineDateInput = document.getElementById("timeline-date-input");
const timelinePrevBtn = document.getElementById("timeline-prev-btn");
const timelineNextBtn = document.getElementById("timeline-next-btn");
const timelineTodayBtn = document.getElementById("timeline-today-btn");
const timelineAddBtn = document.getElementById("timeline-add-btn");
const timelineSaveBtn = document.getElementById("timeline-save-btn");
const timelineCancelBtn = document.getElementById("timeline-cancel-btn");
const timelineCopyBtn = document.getElementById("timeline-copy-btn");
const timelineCalendarBtn = document.getElementById("timeline-calendar-btn");
const timelineSyncWeekBtn = document.getElementById("timeline-sync-week-btn");
const timelineAllDayEl = document.getElementById("timeline-allday");
const timelineCopyPanel = document.getElementById("timeline-copy-panel");
const timelineCopyDateInput = document.getElementById("timeline-copy-date-input");
const timelineCopyConfirmBtn = document.getElementById("timeline-copy-confirm-btn");
const timelineCopyCancelBtn = document.getElementById("timeline-copy-cancel-btn");
const timelineCopyMsg = document.getElementById("timeline-copy-msg");
const timelineVizTrackEl = document.getElementById("timeline-viz-track");
const timelineVizAboveEl = document.getElementById("timeline-viz-above");
const timelineVizBelowEl = document.getElementById("timeline-viz-below");
const timelineVizTicksEl = document.getElementById("timeline-viz-ticks");
const timelineVizEl = document.getElementById("timeline-viz");
const timelineOrientationBtn = document.getElementById("timeline-orientation-btn");

let timelineBlocks = [];
let timelineAllDay = [];
let timelineSavedSnapshot = [];
// The day on screen; null until the tab first loads (setTab checks it).
export let timelineLoadedDate = null;
let timelineDirty = false;
let timelineRenderTimer = null;
let timelineRenderTimerRowIdx = null;
// Horizontal on every screen size, phones included — the toggle is there when a
// day is dense enough to want the vertical read. Review inherits this default.
export let timelineOrientation = localStorage.getItem("dash-timeline-orientation") || "horizontal";

function applyTimelineOrientation() {
  timelineVizEl.dataset.orientation = timelineOrientation;
  const next = timelineOrientation === "horizontal" ? "vertical" : "horizontal";
  timelineOrientationBtn.innerHTML = orientationToggleHtml(timelineOrientation);
  timelineOrientationBtn.setAttribute("aria-label", `Switch to ${next} planner view`);
}
applyTimelineOrientation();

timelineOrientationBtn.addEventListener("click", () => {
  timelineOrientation = timelineOrientation === "horizontal" ? "vertical" : "horizontal";
  localStorage.setItem("dash-timeline-orientation", timelineOrientation);
  applyTimelineOrientation();
  renderTimelineViz();
});

function refreshTimelineButtons() {
  const hasInvalid = !!timelineListEl.querySelector(".invalid");
  timelineSaveBtn.disabled = !timelineDirty || hasInvalid;
  timelineCancelBtn.disabled = !timelineDirty;
}

function setTimelineDirty(dirty) {
  timelineDirty = dirty;
  refreshTimelineButtons();
}

function renderTimelineBlock(b, idx) {
  // Calendar-owned rows are read-only: the hourly sync rewrites them from the
  // calendar, so any edit made here would silently disappear. Edit the event in
  // the calendar instead.
  const fromCal = b.source === "calendar";
  const ro = fromCal ? " readonly disabled" : "";
  const calTip = "From your calendar — edit it in the calendar, not here";
  return `
    <div class="timeline-block${fromCal ? " from-calendar" : ""}" data-idx="${idx}"${fromCal ? ` title="${attrEscape(calTip)}"` : ""}>
      <div class="timeline-block-time">
        <input type="time" class="timeline-input" data-field="start" value="${attrEscape(b.start)}"${ro} />
        <span class="timeline-time-sep">–</span>
        <input type="time" class="timeline-input" data-field="end" value="${attrEscape(b.end)}"${ro} />
        <span class="timeline-duration">${escapeHtml(timelineDurationLabel(b.start, b.end))}</span>
      </div>
      <input type="text" class="timeline-input timeline-title" data-field="title" placeholder="What's happening?" value="${attrEscape(b.title || "")}"${ro} />
      ${fromCal ? `<span class="timeline-cal-badge" title="${attrEscape(calTip)}">cal</span>` : ""}
      ${fromCal
        ? `<button class="timeline-delete" disabled aria-label="Calendar events can't be deleted here" title="${attrEscape(calTip)}">×</button>`
        : `<button class="timeline-delete" data-idx="${idx}" aria-label="Delete block">×</button>`}
    </div>
  `;
}

function renderTimelineAllDay() {
  if (!timelineAllDayEl) return;
  if (timelineAllDay.length === 0) {
    timelineAllDayEl.hidden = true;
    timelineAllDayEl.innerHTML = "";
    return;
  }
  timelineAllDayEl.hidden = false;
  timelineAllDayEl.innerHTML =
    `<span class="timeline-allday-label">All-day</span>` +
    timelineAllDay.map(() => `<span class="timeline-allday-pill"></span>`).join("");
  // Titles come from the calendar — set as text so they can't inject markup.
  const pills = timelineAllDayEl.querySelectorAll(".timeline-allday-pill");
  timelineAllDay.forEach((a, i) => {
    if (pills[i]) pills[i].textContent = a.title || "(untitled)";
  });
}

// The chart's current window (see computeTimelineVizRange); the drag math reads it.
let TIMELINE_VIZ_START_MIN = TIMELINE_VIZ_DEFAULT_START_MIN;
let TIMELINE_VIZ_END_MIN = TIMELINE_VIZ_DEFAULT_END_MIN;
let TIMELINE_VIZ_SPAN_MIN = TIMELINE_VIZ_END_MIN - TIMELINE_VIZ_START_MIN;

// ── Dragging blocks in the visualization ────────────────
// Only manual blocks move; calendar-owned ones are re-synced hourly so any
// edit here would be silently reverted. The arithmetic is dragBlockMinutes in
// planner-format.js.
let timelineDrag = null;
let timelineVizFrozenRange = null;
let timelineDragFrame = null;

/** Pointer position → minutes on whichever axis the current orientation uses. */
function timelineVizPointerMinutes(e) {
  const rect = timelineVizTrackEl.getBoundingClientRect();
  const vertical = timelineOrientation === "vertical";
  const size = vertical ? rect.height : rect.width;
  if (!size) return TIMELINE_VIZ_START_MIN;
  const offset = vertical ? e.clientY - rect.top : e.clientX - rect.left;
  return TIMELINE_VIZ_START_MIN + (offset / size) * TIMELINE_VIZ_SPAN_MIN;
}

/** Keep the editor row below in step with the bar being dragged. */
function syncTimelineRowInputs(block) {
  const idx = timelineBlocks.indexOf(block);
  const row = timelineListEl.querySelector(`.timeline-block[data-idx="${idx}"]`);
  if (!row) return;
  const startInput = row.querySelector('[data-field="start"]');
  const endInput = row.querySelector('[data-field="end"]');
  if (startInput) startInput.value = block.start;
  if (endInput) endInput.value = block.end;
  const dur = row.querySelector(".timeline-duration");
  if (dur) dur.textContent = timelineDurationLabel(block.start, block.end);
}

function scheduleTimelineDragFrame(block) {
  if (timelineDragFrame) return;
  timelineDragFrame = requestAnimationFrame(() => {
    timelineDragFrame = null;
    renderTimelineViz();
    syncTimelineRowInputs(block);
  });
}

function onTimelineVizPointerDown(e) {
  if (e.button != null && e.button !== 0) return;
  const seg = e.target.closest(".timeline-viz-segment");
  if (!seg || !seg.dataset.manual) return;
  const block = timelineBlocks.find((b) => b.id === seg.dataset.blockId);
  if (!block) return;

  const edge = e.target.closest(".timeline-viz-handle")?.dataset.edge;
  const mode = edge === "start" ? "resize-start" : edge === "end" ? "resize-end" : "move";

  // Pin the axis exactly as it is. Recomputing it mid-drag would rescale under
  // the cursor; changing it *here* would make the chart jump on every click.
  // The room to drag outward comes from computeTimelineVizRange's edge padding instead.
  timelineVizFrozenRange = { start: TIMELINE_VIZ_START_MIN, end: TIMELINE_VIZ_END_MIN };

  timelineDrag = {
    id: block.id,
    mode,
    grabMin: timelineVizPointerMinutes(e),
    origStart: timeToMinutes(block.start),
    origEnd: timeToMinutes(block.end),
    moved: false,
  };
  // Capture on the container rather than the bar — the bar is destroyed on every
  // re-render, which would drop the capture mid-drag.
  try { timelineVizEl.setPointerCapture(e.pointerId); } catch {}
  timelineVizEl.classList.add("dragging");
  e.preventDefault();
}

function onTimelineVizPointerMove(e) {
  if (!timelineDrag) return;
  const block = timelineBlocks.find((b) => b.id === timelineDrag.id);
  if (!block) return;

  const { start, end } = dragBlockMinutes({
    mode: timelineDrag.mode,
    origStart: timelineDrag.origStart,
    origEnd: timelineDrag.origEnd,
    delta: timelineVizPointerMinutes(e) - timelineDrag.grabMin,
    winStart: TIMELINE_VIZ_START_MIN,
    winEnd: TIMELINE_VIZ_END_MIN,
  });

  const nextStart = minutesToTime(start);
  const nextEnd = minutesToTime(end);
  if (nextStart === block.start && nextEnd === block.end) return;
  block.start = nextStart;
  block.end = nextEnd;
  timelineDrag.moved = true;
  scheduleTimelineDragFrame(block);
}

function onTimelineVizPointerUp(e) {
  if (!timelineDrag) return;
  const moved = timelineDrag.moved;
  timelineDrag = null;
  timelineVizFrozenRange = null;
  if (timelineDragFrame) {
    cancelAnimationFrame(timelineDragFrame);
    timelineDragFrame = null;
  }
  timelineVizEl.classList.remove("dragging");
  try { timelineVizEl.releasePointerCapture(e.pointerId); } catch {}
  if (moved) {
    setTimelineDirty(true);
    renderTimeline();
  } else {
    renderTimelineViz();
  }
}

if (timelineVizTrackEl) {
  timelineVizTrackEl.addEventListener("pointerdown", onTimelineVizPointerDown);
  timelineVizEl.addEventListener("pointermove", onTimelineVizPointerMove);
  timelineVizEl.addEventListener("pointerup", onTimelineVizPointerUp);
  timelineVizEl.addEventListener("pointercancel", onTimelineVizPointerUp);
}

function renderTimelineViz() {
  if (!timelineVizTrackEl) return;

  // While a block is being dragged the window is pinned. Recomputing it mid-drag
  // would rescale the axis under the cursor and the block would run away.
  const range = timelineVizFrozenRange || computeTimelineVizRange(timelineBlocks);
  // The drag math reads the window off these globals.
  TIMELINE_VIZ_START_MIN = range.start;
  TIMELINE_VIZ_END_MIN = range.end;
  TIMELINE_VIZ_SPAN_MIN = TIMELINE_VIZ_END_MIN - TIMELINE_VIZ_START_MIN;

  renderDayViz({
    blocks: timelineBlocks,
    orientation: timelineOrientation,
    range,
    els: {
      trackEl: timelineVizTrackEl,
      aboveEl: timelineVizAboveEl,
      belowEl: timelineVizBelowEl,
      ticksEl: timelineVizTicksEl,
    },
    interactive: true,
  });
}

function scheduleTimelineReorder(rowIdx) {
  clearTimeout(timelineRenderTimer);
  timelineRenderTimerRowIdx = rowIdx;
  timelineRenderTimer = setTimeout(() => {
    timelineRenderTimer = null;
    timelineRenderTimerRowIdx = null;
    renderTimeline();
  }, 3000);
}

function wireTimelineInputs() {
  timelineListEl.querySelectorAll(".timeline-input").forEach((input) => {
    input.addEventListener("input", () => updateTimelineField(input));
    if (input.dataset.field === "start" || input.dataset.field === "end") {
      const rowIdx = input.closest(".timeline-block")?.dataset.idx;
      // Leaving either time input on this block starts a 3s countdown to
      // reorder the list. Re-entering EITHER time input on this SAME block
      // before the countdown finishes cancels it, so editing start then end
      // doesn't trigger a mid-edit reorder. Moving to this block's title,
      // another block, or anywhere else does NOT cancel it — the countdown
      // keeps running and reorders once 3s pass without touching these two
      // fields again.
      input.addEventListener("blur", () => scheduleTimelineReorder(rowIdx));
      input.addEventListener("focus", () => {
        if (timelineRenderTimer && rowIdx === timelineRenderTimerRowIdx) {
          clearTimeout(timelineRenderTimer);
          timelineRenderTimer = null;
          timelineRenderTimerRowIdx = null;
        }
      });
    }
  });
  timelineListEl.querySelectorAll(".timeline-delete").forEach((btn) => {
    btn.addEventListener("click", () => {
      // Calendar rows carry no data-idx; Number(undefined) is NaN and
      // splice(NaN, 1) would silently remove the first block instead.
      const idx = Number(btn.dataset.idx);
      if (!Number.isInteger(idx)) return;
      if (timelineBlocks[idx]?.source === "calendar") return;
      timelineBlocks.splice(idx, 1);
      setTimelineDirty(true);
      renderTimeline();
    });
  });
}

function updateTimelineField(input) {
  const row = input.closest(".timeline-block");
  const idx = Number(row.dataset.idx);
  const field = input.dataset.field;
  const block = timelineBlocks[idx];
  if (!block) return;
  if (block.source === "calendar") return; // owned by the sync, not editable here
  if (field === "start" || field === "end") {
    const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(input.value);
    input.classList.toggle("invalid", !valid);
    if (valid) {
      block[field] = input.value;
      const dur = row.querySelector(".timeline-duration");
      if (dur) dur.textContent = timelineDurationLabel(block.start, block.end);
      renderTimelineViz();
    }
  } else {
    block[field] = input.value;
    if (field === "title") {
      const seg = timelineVizTrackEl.querySelector(`.timeline-viz-segment[data-block-id="${CSS.escape(block.id)}"]`);
      if (seg) seg.title = `${block.title || "Untitled"} · ${fmtTimelineClock(block.start)}–${fmtTimelineClock(block.end)}`;
      const label = document.querySelector(`.timeline-viz-label[data-block-id="${CSS.escape(block.id)}"] .timeline-viz-label-box`);
      if (label) label.textContent = block.title || "Untitled";
    }
  }
  setTimelineDirty(true);
}

// The week sweep always starts from today, so offering it while looking at some
// other day would be misleading — it wouldn't touch the day on screen.
function updateTimelineSyncWeekVisibility() {
  if (!timelineSyncWeekBtn) return;
  const shown = timelineLoadedDate || timelineDateInput.value;
  timelineSyncWeekBtn.hidden = shown !== todayLocalISO();
}

function renderTimeline() {
  clearTimeout(timelineRenderTimer);
  timelineRenderTimer = null;
  updateTimelineSyncWeekVisibility();
  renderTimelineViz();
  renderTimelineAllDay();
  if (timelineBlocks.length === 0) {
    timelineListEl.innerHTML = `<div class="empty">No blocks yet. Add one to start planning your day.</div>`;
    return;
  }
  const ordered = timelineBlocks.map((b, i) => ({ b, i })).sort((a, b) => a.b.start.localeCompare(b.b.start));
  timelineListEl.innerHTML = ordered.map(({ b, i }) => renderTimelineBlock(b, i)).join("");
  wireTimelineInputs();
  refreshTimelineButtons();
}

export async function loadTimeline(date) {
  const targetDate = date || timelineDateInput.value || todayLocalISO();
  if (timelineDirty && timelineLoadedDate && targetDate !== timelineLoadedDate) {
    if (!confirm(`Discard unsaved changes to ${timelineLoadedDate}?`)) {
      timelineDateInput.value = timelineLoadedDate;
      return;
    }
  }
  timelineDateInput.value = targetDate;
  timelineListEl.innerHTML = `<div class="empty">Loading…</div>`;
  try {
    const res = await fetch(`/api/timeline?date=${encodeURIComponent(targetDate)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    timelineBlocks = (data.blocks || []).map((b) => ({ ...b }));
    timelineAllDay = (data.allDay || []).map((a) => ({ ...a }));
    timelineSavedSnapshot = timelineBlocks.map((b) => ({ ...b }));
    timelineLoadedDate = targetDate;
    timelineDirty = false;
    renderTimeline();
  } catch (err) {
    timelineListEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}

async function saveTimeline() {
  if (timelineListEl.querySelector(".invalid")) return;
  timelineSaveBtn.disabled = true;
  try {
    const res = await fetch("/api/timeline/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: timelineLoadedDate, blocks: timelineBlocks }),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { const body = await res.json(); if (body.error) msg = body.error; } catch {}
      throw new Error(msg);
    }
    const data = await res.json();
    timelineBlocks = (data.blocks || []).map((b) => ({ ...b }));
    timelineAllDay = (data.allDay || []).map((a) => ({ ...a }));
    timelineSavedSnapshot = timelineBlocks.map((b) => ({ ...b }));
    timelineDirty = false;
    renderTimeline();
  } catch (err) {
    alert("Save failed: " + err.message);
  } finally {
    refreshTimelineButtons();
  }
}

function cancelTimeline() {
  if (!timelineDirty) return;
  timelineBlocks = timelineSavedSnapshot.map((b) => ({ ...b }));
  timelineDirty = false;
  renderTimeline();
}

timelinePrevBtn.addEventListener("click", () => loadTimeline(isoWithOffset(timelineDateInput.value || todayLocalISO(), -1)));
timelineNextBtn.addEventListener("click", () => loadTimeline(isoWithOffset(timelineDateInput.value || todayLocalISO(), 1)));
timelineTodayBtn.addEventListener("click", () => loadTimeline(todayLocalISO()));
timelineDateInput.addEventListener("change", () => loadTimeline(timelineDateInput.value));
timelineSaveBtn.addEventListener("click", saveTimeline);
timelineCancelBtn.addEventListener("click", cancelTimeline);
timelineAddBtn.addEventListener("click", () => {
  const sorted = [...timelineBlocks].sort((a, b) => a.start.localeCompare(b.start));
  const last = sorted[sorted.length - 1];
  let start;
  if (last) {
    start = last.end;
  } else {
    const now = new Date();
    const roundedMin = now.getMinutes() < 30 ? 30 : 0;
    const h = now.getMinutes() < 30 ? now.getHours() : (now.getHours() + 1) % 24;
    start = `${String(h).padStart(2, "0")}:${String(roundedMin).padStart(2, "0")}`;
  }
  const [sh, sm] = start.split(":").map(Number);
  const end = `${String((sh + 1) % 24).padStart(2, "0")}:${String(sm).padStart(2, "0")}`;
  timelineBlocks.push({
    id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    start,
    end,
    title: "",
    notes: "",
  });
  setTimelineDirty(true);
  renderTimeline();
  requestAnimationFrame(() => {
    const idx = timelineBlocks.length - 1;
    timelineListEl.querySelector(`.timeline-block[data-idx="${idx}"] .timeline-title`)?.focus();
  });
});

timelineCalendarBtn.addEventListener("click", async () => {
  const date = timelineLoadedDate || todayLocalISO();
  if (timelineDirty && !confirm(`Discard unsaved changes to ${date} and refresh from calendar?`)) return;
  const label = timelineCalendarBtn.textContent;
  timelineCalendarBtn.disabled = true;
  timelineCalendarBtn.textContent = "Syncing…";
  try {
    const res = await fetch("/api/timeline/refresh-calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.skipped) {
      alert(`Calendar sync skipped: ${data.skipped}`);
      return;
    }
    timelineDirty = false;
    await loadTimeline(date);
  } catch (err) {
    alert("Calendar refresh failed: " + err.message);
  } finally {
    timelineCalendarBtn.disabled = false;
    timelineCalendarBtn.textContent = label;
  }
});

timelineSyncWeekBtn.addEventListener("click", async () => {
  const date = timelineLoadedDate || todayLocalISO();
  if (timelineDirty && !confirm(`Discard unsaved changes to ${date} and sync 7 days from the calendar?`)) return;
  const label = timelineSyncWeekBtn.textContent;
  timelineSyncWeekBtn.disabled = true;
  timelineCalendarBtn.disabled = true;
  timelineSyncWeekBtn.textContent = "Syncing 7 days…";
  try {
    // No date in the body = the same full-window sweep the hourly job runs.
    const res = await fetch("/api/timeline/refresh-calendar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const days = data.days || [];
    const skipped = days.find((d) => d.skipped);
    if (skipped) {
      alert(`Calendar sync skipped: ${skipped.skipped}`);
      return;
    }
    timelineDirty = false;
    await loadTimeline(date);
  } catch (err) {
    alert("Calendar sync failed: " + err.message);
  } finally {
    timelineSyncWeekBtn.disabled = false;
    timelineCalendarBtn.disabled = false;
    timelineSyncWeekBtn.textContent = label;
  }
});

timelineCopyBtn.addEventListener("click", () => {
  timelineCopyPanel.hidden = !timelineCopyPanel.hidden;
  if (!timelineCopyPanel.hidden) {
    timelineCopyDateInput.value = isoWithOffset(timelineLoadedDate || todayLocalISO(), -1);
    timelineCopyMsg.textContent = "";
    timelineCopyMsg.className = "timeline-copy-msg";
  }
});

timelineCopyCancelBtn.addEventListener("click", () => {
  timelineCopyPanel.hidden = true;
});

timelineCopyConfirmBtn.addEventListener("click", async () => {
  const sourceDate = timelineCopyDateInput.value;
  if (!sourceDate) return;
  if (sourceDate === timelineLoadedDate) {
    timelineCopyMsg.textContent = "That's the current day.";
    timelineCopyMsg.className = "timeline-copy-msg err";
    return;
  }
  timelineCopyConfirmBtn.disabled = true;
  timelineCopyMsg.textContent = "Loading…";
  timelineCopyMsg.className = "timeline-copy-msg";
  try {
    const res = await fetch(`/api/timeline?date=${encodeURIComponent(sourceDate)}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const sourceBlocks = data.blocks || [];
    if (sourceBlocks.length === 0) {
      timelineCopyMsg.textContent = `No blocks found on ${sourceDate}.`;
      timelineCopyMsg.className = "timeline-copy-msg err";
      return;
    }
    if (timelineBlocks.length > 0 && !confirm(`Replace all ${timelineBlocks.length} block${timelineBlocks.length === 1 ? "" : "s"} on ${timelineLoadedDate} with ${sourceBlocks.length} block${sourceBlocks.length === 1 ? "" : "s"} from ${sourceDate}?`)) {
      timelineCopyMsg.textContent = "";
      return;
    }
    timelineBlocks = sourceBlocks.map((b) => {
      // A copied block belongs to the new day, not to the source day's calendar
      // event — drop the ownership marker so the sync treats it as Steve's.
      const { source, calEventId, ...rest } = b;
      return { ...rest, id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` };
    });
    setTimelineDirty(true);
    renderTimeline();
    timelineCopyPanel.hidden = true;
  } catch (err) {
    timelineCopyMsg.textContent = "Failed: " + err.message;
    timelineCopyMsg.className = "timeline-copy-msg err";
  } finally {
    timelineCopyConfirmBtn.disabled = false;
  }
});
