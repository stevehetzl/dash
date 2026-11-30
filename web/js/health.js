// The Health tab: a chart per metric for every lab-report CSV in
// data/reports/health. setTab in web/js/nav.js calls loadHealth when the tab
// opens; it fetches once.
import { escapeHtml, encodePath } from "./format.js";
import { formatRange, healthPanelTitle, isInRange, parseHealthSeries } from "./health-format.js";
import { findLibraryDir } from "./library-format.js";

let healthLoaded = false;
const healthContentEl = document.getElementById("health-content");
const healthCountEl = document.getElementById("health-count");

function renderHealthChart(meta, points, range) {
  const W = 280;
  const H = 110;
  const pad = { top: 14, right: 10, bottom: 22, left: 32 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const dates = points.map((p) => p.t);
  const tMin = Math.min(...dates);
  const tMax = Math.max(...dates);
  const tSpan = Math.max(1, tMax - tMin);

  const values = points.map((p) => p.v);
  let yMin = Math.min(...values);
  let yMax = Math.max(...values);
  if (range?.min != null) yMin = Math.min(yMin, range.min);
  if (range?.max != null) yMax = Math.max(yMax, range.max);
  if (yMin === yMax) { yMin -= 1; yMax += 1; }
  const ySpan = yMax - yMin;
  // 8% padding on top/bottom so points don't sit on the edge.
  yMin -= ySpan * 0.08;
  yMax += ySpan * 0.08;

  const xOf = (t) => pad.left + (points.length === 1 ? innerW / 2 : ((t - tMin) / tSpan) * innerW);
  const yOf = (v) => pad.top + (1 - (v - yMin) / (yMax - yMin)) * innerH;

  // Normal-range band
  let bandRect = "";
  if (range) {
    const top = range.max != null ? yOf(range.max) : pad.top;
    const bottom = range.min != null ? yOf(range.min) : pad.top + innerH;
    if (bottom > top) {
      bandRect = `<rect x="${pad.left}" y="${top}" width="${innerW}" height="${bottom - top}" fill="rgba(74,222,128,0.10)" />`;
    }
  }

  // Axes (subtle baseline)
  const axis = `<line x1="${pad.left}" y1="${pad.top + innerH}" x2="${pad.left + innerW}" y2="${pad.top + innerH}" stroke="#262d38" />` +
               `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + innerH}" stroke="#262d38" />`;

  // Y ticks (min/max)
  const yTicks =
    `<text x="${pad.left - 4}" y="${pad.top + 4}" text-anchor="end" font-size="9" fill="#8a94a6">${yMax.toFixed(yMax >= 100 ? 0 : 1)}</text>` +
    `<text x="${pad.left - 4}" y="${pad.top + innerH}" text-anchor="end" font-size="9" fill="#8a94a6">${yMin.toFixed(yMin >= 100 ? 0 : 1)}</text>`;

  // X ticks: first/last dates
  const fmtDate = (ms) => {
    const d = new Date(ms);
    return `${String(d.getMonth() + 1)}/${String(d.getDate()).padStart(2, "0")}/${String(d.getFullYear()).slice(-2)}`;
  };
  const xTicks =
    `<text x="${pad.left}" y="${H - 6}" text-anchor="start" font-size="9" fill="#8a94a6">${fmtDate(tMin)}</text>` +
    (tMin === tMax ? "" : `<text x="${pad.left + innerW}" y="${H - 6}" text-anchor="end" font-size="9" fill="#8a94a6">${fmtDate(tMax)}</text>`);

  // Line + points
  let pathD = "";
  if (points.length > 1) {
    pathD = points.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.t).toFixed(1)},${yOf(p.v).toFixed(1)}`).join(" ");
  }
  const line = pathD ? `<path d="${pathD}" fill="none" stroke="#5aa9ff" stroke-width="1.5" />` : "";
  const dots = points.map((p) => {
    const ok = isInRange(p.v, range);
    const color = ok ? "#5aa9ff" : "#fbbf24";
    const dateStr = new Date(p.t).toISOString().slice(0, 10);
    return `<circle cx="${xOf(p.t).toFixed(1)}" cy="${yOf(p.v).toFixed(1)}" r="3" fill="${color}" stroke="#0b0d10" stroke-width="1"><title>${dateStr}: ${p.v}${meta.units ? " " + meta.units : ""}</title></circle>`;
  }).join("");

  const latest = points[points.length - 1];
  const latestOk = isInRange(latest.v, range);
  const latestCls = latestOk ? "ok" : "warn";
  const rangeStr = formatRange(range);

  return `
    <div class="health-chart">
      <div class="health-chart-head">
        <div class="health-chart-title">${escapeHtml(meta.label)}${meta.units ? ` <span class="health-units">${escapeHtml(meta.units)}</span>` : ""}</div>
        <div class="health-chart-latest ${latestCls}">${escapeHtml(String(latest.v))}${rangeStr ? `<span class="health-range">ref ${escapeHtml(rangeStr)}</span>` : ""}</div>
      </div>
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="health-chart-svg">
        ${bandRect}${axis}${yTicks}${xTicks}${line}${dots}
      </svg>
    </div>
  `;
}

function renderHealthPanel(fileName, csvText) {
  const charts = parseHealthSeries(csvText).map(({ meta, points, range }) => renderHealthChart(meta, points, range));
  if (charts.length === 0) return "";
  return `
    <section class="health-panel">
      <h3 class="health-panel-title">${escapeHtml(healthPanelTitle(fileName))}</h3>
      <div class="health-charts-grid">${charts.join("")}</div>
    </section>
  `;
}

// The library tree is the whole notebook, and more than one folder in it is
// called "health" — so this walks to the one exact path rather than hunting
// for a name.
const HEALTH_REPORTS_DIR = "data/reports/health";

export async function loadHealth() {
  if (healthLoaded) return;
  healthLoaded = true;
  try {
    const res = await fetch("/api/library/items", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { tree } = await res.json();
    const healthDir = findLibraryDir(tree || { dirs: [], files: [] }, HEALTH_REPORTS_DIR);
    if (!healthDir) {
      healthContentEl.innerHTML = `<div class="empty">No ${HEALTH_REPORTS_DIR}/ directory.</div>`;
      return;
    }
    const csvFiles = (healthDir.files || []).filter((f) => f.name.toLowerCase().endsWith(".csv"));
    if (csvFiles.length === 0) {
      healthContentEl.innerHTML = `<div class="empty">No CSV reports in health/.</div>`;
      return;
    }
    healthCountEl.textContent = csvFiles.length;
    healthContentEl.innerHTML = `<div class="empty">Loading ${csvFiles.length} panel${csvFiles.length === 1 ? "" : "s"}…</div>`;
    const texts = await Promise.all(
      csvFiles.map((f) =>
        fetch(`/api/library/file/${encodePath(f.path)}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.text() : ""))
          .catch(() => "")
      )
    );
    const panels = csvFiles.map((f, i) => (texts[i] ? renderHealthPanel(f.name, texts[i]) : "")).filter(Boolean);
    healthContentEl.innerHTML = panels.length ? panels.join("") : `<div class="empty">No chartable metrics.</div>`;
  } catch (err) {
    healthLoaded = false;
    healthContentEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}
