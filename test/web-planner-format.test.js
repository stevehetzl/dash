import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TIMELINE_VIZ_DEFAULT_START_MIN,
  TIMELINE_VIZ_DEFAULT_END_MIN,
  computeTimelineVizRange,
  dragBlockMinutes,
  fmtExpenseCategory,
  fmtTimelineClock,
  fmtTimelineClockMin,
  orientationToggleHtml,
  snapDragMinutes,
  timelineDurationLabel,
  vizTickLabels,
  weatherGlyphType,
} from "../web/js/planner-format.js";

test("timelineDurationLabel shows minutes, hours, or both", () => {
  assert.equal(timelineDurationLabel("09:00", "09:45"), "45m");
  assert.equal(timelineDurationLabel("09:00", "11:00"), "2h");
  assert.equal(timelineDurationLabel("09:00", "10:30"), "1h 30m");
});

test("timelineDurationLabel wraps an end before the start past midnight", () => {
  assert.equal(timelineDurationLabel("23:00", "01:15"), "2h 15m");
});

test("fmtTimelineClock drops :00 and uses a/p", () => {
  assert.equal(fmtTimelineClock("00:00"), "12a");
  assert.equal(fmtTimelineClock("09:00"), "9a");
  assert.equal(fmtTimelineClock("12:00"), "12p");
  assert.equal(fmtTimelineClock("13:05"), "1:05p");
});

test("fmtTimelineClockMin formats minutes since midnight", () => {
  assert.equal(fmtTimelineClockMin(0), "12a");
  assert.equal(fmtTimelineClockMin(9 * 60 + 30), "9:30a");
  assert.equal(fmtTimelineClockMin(24 * 60), "12a");
});

test("computeTimelineVizRange falls back to the default window with no blocks", () => {
  assert.deepEqual(computeTimelineVizRange([]), { start: TIMELINE_VIZ_DEFAULT_START_MIN, end: TIMELINE_VIZ_DEFAULT_END_MIN });
});

test("computeTimelineVizRange pads the blocks and snaps out to the hour", () => {
  const range = computeTimelineVizRange([
    { start: "09:00", end: "10:00" },
    { start: "13:00", end: "14:00" },
  ]);
  // 9:00 − 15m → 8:00; 14:00 + 15m → 15:00.
  assert.deepEqual(range, { start: 8 * 60, end: 15 * 60 });
});

test("computeTimelineVizRange widens a short day to at least three hours", () => {
  const range = computeTimelineVizRange([{ start: "10:00", end: "10:30" }]);
  assert.equal(range.end - range.start, 3 * 60);
  assert.ok(range.start <= 10 * 60 && range.end >= 10 * 60 + 30);
});

test("computeTimelineVizRange stays within the day", () => {
  const range = computeTimelineVizRange([{ start: "00:05", end: "23:55" }]);
  assert.deepEqual(range, { start: 0, end: 24 * 60 });
});

test("vizTickLabels gives five evenly spaced labels across the window", () => {
  assert.deepEqual(vizTickLabels({ start: 8 * 60, end: 16 * 60 }), ["8a", "10a", "12p", "2p", "4p"]);
});

test("snapDragMinutes rounds to five minutes", () => {
  assert.equal(snapDragMinutes(62), 60);
  assert.equal(snapDragMinutes(63), 65);
});

test("dragBlockMinutes moves a block, keeping its length and the window", () => {
  const base = { origStart: 600, origEnd: 660, winStart: 480, winEnd: 900 };
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "move", delta: 31 }), { start: 630, end: 690 });
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "move", delta: 1000 }), { start: 840, end: 900 });
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "move", delta: -1000 }), { start: 480, end: 540 });
});

test("dragBlockMinutes resizes an edge, keeping at least five minutes", () => {
  const base = { origStart: 600, origEnd: 660, winStart: 480, winEnd: 900 };
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "resize-start", delta: -20 }), { start: 580, end: 660 });
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "resize-start", delta: 500 }), { start: 655, end: 660 });
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "resize-end", delta: 14 }), { start: 600, end: 675 });
  assert.deepEqual(dragBlockMinutes({ ...base, mode: "resize-end", delta: -500 }), { start: 600, end: 605 });
});

test("orientationToggleHtml offers the other orientation", () => {
  assert.match(orientationToggleHtml("horizontal"), /<span class="btn-label">Vertical<\/span>$/);
  assert.match(orientationToggleHtml("vertical"), /<span class="btn-label">Horizontal<\/span>$/);
});

test("fmtExpenseCategory lowercases and spaces a bank category", () => {
  assert.equal(fmtExpenseCategory("FOOD_AND_DRINK"), "food and drink");
  assert.equal(fmtExpenseCategory(""), "");
  assert.equal(fmtExpenseCategory(undefined), "");
});

test("weatherGlyphType prefers the icon code", () => {
  assert.equal(weatherGlyphType({ icon: "01d", conditions: "rain" }), "sun");
  assert.equal(weatherGlyphType({ icon: "10n" }), "rain");
  assert.equal(weatherGlyphType({ icon: "50d" }), "fog");
});

test("weatherGlyphType falls back to the conditions text, then cloud", () => {
  assert.equal(weatherGlyphType({ conditions: "Thunderstorm" }), "storm");
  assert.equal(weatherGlyphType({ conditions: "scattered clouds" }), "partly");
  assert.equal(weatherGlyphType({ conditions: "Overcast clouds" }), "cloud");
  assert.equal(weatherGlyphType({ conditions: "Clear" }), "sun");
  assert.equal(weatherGlyphType({ conditions: "" }), "cloud");
});
