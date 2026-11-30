// Pure helpers for the Health tab (web/js/health.js): reading the lab-report
// CSVs into chartable series. No DOM, so node --test can cover them
// (test/web-health-format.test.js).
import { parseCsv } from "./csv.js";
import { splitMetricLabel } from "./nutrient-format.js";

/** "5.4", "<0.5", ">= 60", "≈3" → the number; anything else → null. */
export function parseLabValue(raw) {
  if (raw == null) return null;
  const v = String(raw).trim();
  if (!v) return null;
  const m = v.match(/^([<>]=?|≈)?\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[2]);
  if (!Number.isFinite(n)) return null;
  return n;
}

/** "70-99" → { min, max }; "<200" → { max }; ">40" → { min }; otherwise null. */
export function parseHealthRange(raw) {
  if (!raw) return null;
  const v = String(raw).trim();
  if (!v) return null;
  let m;
  if ((m = v.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/))) {
    return { min: parseFloat(m[1]), max: parseFloat(m[2]) };
  }
  if ((m = v.match(/^<\s*=?\s*(-?\d+(?:\.\d+)?)/))) return { max: parseFloat(m[1]) };
  if ((m = v.match(/^>\s*=?\s*(-?\d+(?:\.\d+)?)/))) return { min: parseFloat(m[1]) };
  return null;
}

/** Inside the range, or nothing to judge against. */
export function isInRange(value, range) {
  if (value == null || !range) return true;
  if (range.min != null && value < range.min) return false;
  if (range.max != null && value > range.max) return false;
  return true;
}

export function formatRange(range) {
  if (!range) return "";
  if (range.min != null && range.max != null) return `${range.min}–${range.max}`;
  if (range.max != null) return `<${range.max}`;
  if (range.min != null) return `>${range.min}`;
  return "";
}

/** "lipid-panel.csv" → "Lipid Panel". */
export function healthPanelTitle(fileName) {
  return fileName.replace(/\.csv$/i, "").replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * One report CSV as chartable series: column 0 is the date, every other column
 * a metric. An optional second row whose first cell says "normal_range" holds
 * each metric's reference range. Each series is { meta: { label, units },
 * points: [{ t, v }] oldest first, range }; a metric with no readable value is
 * left out.
 */
export function parseHealthSeries(csvText) {
  const rows = parseCsv(csvText);
  if (rows.length < 2) return [];
  const header = rows[0];
  const rangeRow = rows[1] && /normal_range/i.test(rows[1][0] || "") ? rows[1] : null;
  const dataRows = rangeRow ? rows.slice(2) : rows.slice(1);
  if (dataRows.length === 0) return [];

  const series = [];
  for (let col = 1; col < header.length; col++) {
    const points = [];
    for (const r of dataRows) {
      const dStr = (r[0] || "").trim();
      if (!dStr) continue;
      const t = Date.parse(dStr);
      if (!Number.isFinite(t)) continue;
      const v = parseLabValue(r[col]);
      if (v == null) continue;
      points.push({ t, v });
    }
    if (points.length === 0) continue;
    points.sort((a, b) => a.t - b.t);
    const meta = splitMetricLabel(header[col]);
    const range = rangeRow ? parseHealthRange(rangeRow[col]) : null;
    series.push({ meta, points, range });
  }
  return series;
}
