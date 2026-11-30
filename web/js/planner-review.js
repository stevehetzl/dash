// The Review tab (day recap). setTab in web/js/nav.js calls loadReview each time
// the tab opens.
import { escapeHtml } from "./format.js";
import { todayLocalISO, isoWithOffset } from "./time.js";
import { computeTimelineVizRange, fmtExpenseCategory, orientationToggleHtml, weatherGlyphType } from "./planner-format.js";
import { renderDayViz } from "./planner-viz.js";
import { timelineOrientation } from "./planner.js";

// The counterpart to the planner: the same day chart plus what actually
// happened that day — weather and spend. One /api/review request per day shown;
// each source there fails soft, so a section can be empty on its own. Read-only.
const reviewDateInput = document.getElementById("review-date-input");
const reviewPrevBtn = document.getElementById("review-prev-btn");
const reviewNextBtn = document.getElementById("review-next-btn");
const reviewTodayBtn = document.getElementById("review-today-btn");
const reviewOrientationBtn = document.getElementById("review-orientation-btn");
const reviewAllDayEl = document.getElementById("review-allday");
const reviewVizEl = document.getElementById("review-viz");
const reviewVizTrackEl = document.getElementById("review-viz-track");
const reviewVizAboveEl = document.getElementById("review-viz-above");
const reviewVizBelowEl = document.getElementById("review-viz-below");
const reviewVizTicksEl = document.getElementById("review-viz-ticks");
const reviewTimelineEmptyEl = document.getElementById("review-timeline-empty");
const reviewWeatherEl = document.getElementById("review-weather");
const reviewWeatherSectionEl = document.getElementById("review-weather-section");
const reviewExpensesEl = document.getElementById("review-expenses");
const reviewExpensesSectionEl = document.getElementById("review-expenses-section");
const reviewExpensesTotalEl = document.getElementById("review-expenses-total");

// The day on screen; null until the tab first loads.
export let reviewDate = null;
let reviewData = null;
// The planner's orientation preference is shared — one setting for both charts.
let reviewOrientation = timelineOrientation;

function applyReviewOrientation() {
  reviewVizEl.dataset.orientation = reviewOrientation;
  const next = reviewOrientation === "horizontal" ? "vertical" : "horizontal";
  reviewOrientationBtn.innerHTML = orientationToggleHtml(reviewOrientation);
  reviewOrientationBtn.setAttribute("aria-label", `Switch to ${next} review view`);
}
applyReviewOrientation();

function renderReviewAllDay(allDay) {
  if (!allDay.length) {
    reviewAllDayEl.hidden = true;
    reviewAllDayEl.innerHTML = "";
    return;
  }
  reviewAllDayEl.hidden = false;
  reviewAllDayEl.innerHTML =
    `<span class="timeline-allday-label">All-day</span>` +
    allDay.map(() => `<span class="timeline-allday-pill"></span>`).join("");
  // Titles come from the calendar — set as text so they can't inject markup.
  const pills = reviewAllDayEl.querySelectorAll(".timeline-allday-pill");
  allDay.forEach((a, i) => {
    if (pills[i]) pills[i].textContent = a.title || "(untitled)";
  });
}

function renderReviewViz() {
  const blocks = reviewData?.timeline?.blocks || [];
  reviewVizEl.hidden = blocks.length === 0;
  reviewTimelineEmptyEl.hidden = blocks.length > 0;
  // Reset the placeholder — a previous load may have left an error in it.
  reviewTimelineEmptyEl.textContent = "Nothing planned for this day.";
  if (!blocks.length) return;
  renderDayViz({
    blocks,
    orientation: reviewOrientation,
    range: computeTimelineVizRange(blocks),
    els: {
      trackEl: reviewVizTrackEl,
      aboveEl: reviewVizAboveEl,
      belowEl: reviewVizBelowEl,
      ticksEl: reviewVizTicksEl,
    },
    interactive: false,
  });
}

function renderReviewExpenses(expenses, error) {
  const items = expenses?.items || [];
  reviewExpensesTotalEl.textContent = items.length ? `$${(expenses.total || 0).toFixed(2)}` : "";
  // Nothing posted and nothing broken — a day with no spending says more by
  // leaving the section out than by printing "no expenses."
  reviewExpensesSectionEl.hidden = !items.length && !error;
  if (reviewExpensesSectionEl.hidden) return;
  if (error) {
    reviewExpensesEl.innerHTML = `<div class="empty">Couldn't load spending: ${escapeHtml(error)}</div>`;
    return;
  }
  reviewExpensesEl.innerHTML = `
    <div class="review-expenses">
      ${items.map(() => `
        <div class="review-expense-row">
          <span class="review-expense-name"></span>
          <span class="review-expense-cat"></span>
          <span class="review-expense-amt"></span>
        </div>
      `).join("")}
    </div>
  `;
  // Merchant names come from the bank feed — set as text, never markup.
  const rows = reviewExpensesEl.querySelectorAll(".review-expense-row");
  items.forEach((it, i) => {
    const row = rows[i];
    if (!row) return;
    row.querySelector(".review-expense-name").textContent = it.name;
    row.querySelector(".review-expense-cat").textContent = fmtExpenseCategory(it.category);
    row.querySelector(".review-expense-amt").textContent = `$${it.amount.toFixed(2)}`;
  });
}

// Line-art weather glyphs, sized by the container's font-size.
const WEATHER_SVG = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4"/>',
  cloud: '<path d="M7.5 19h9.8a3.7 3.7 0 0 0 .5-7.4 5.6 5.6 0 0 0-10.7-1.3A4.4 4.4 0 0 0 7.5 19Z"/>',
  partly: '<circle cx="8.4" cy="8" r="3"/><path d="M8.4 2.6v1.6M3 8H1.4M4.6 4.2 3.5 3.1M12.2 4.2l1.1-1.1M13.8 8.6h1.6"/><path d="M9.5 20h7.9a3.3 3.3 0 0 0 .4-6.6 5 5 0 0 0-9.5-1.1A3.9 3.9 0 0 0 9.5 20Z"/>',
  rain: '<path d="M7.5 15.5h9.8a3.7 3.7 0 0 0 .5-7.4A5.6 5.6 0 0 0 7.1 6.8 4.4 4.4 0 0 0 7.5 15.5Z"/><path d="M9 18.5 8 21M13 18.5 12 21M17 18.5 16 21"/>',
  snow: '<path d="M7.5 15.5h9.8a3.7 3.7 0 0 0 .5-7.4A5.6 5.6 0 0 0 7.1 6.8 4.4 4.4 0 0 0 7.5 15.5Z"/><path d="M9 19h.01M13 19h.01M17 19h.01M11 21.5h.01M15 21.5h.01"/>',
  storm: '<path d="M7.5 14.5h9.8a3.7 3.7 0 0 0 .5-7.4A5.6 5.6 0 0 0 7.1 5.8 4.4 4.4 0 0 0 7.5 14.5Z"/><path d="m13 16-3 4h3.5L11 23.5"/>',
  fog: '<path d="M8 12.5h9.3a3.5 3.5 0 0 0 .4-7 5.3 5.3 0 0 0-10.1-1.2A4.2 4.2 0 0 0 8 12.5Z"/><path d="M4 16h16M6 19.5h12"/>',
};

// Every icon in the weather row is drawn on the same 24-box at the same size.
function weatherSvg(shape) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
}

const WEATHER_STAT_SVG = {
  hi: '<path d="M12 19.5V5M6.5 10.5 12 5l5.5 5.5"/>',
  lo: '<path d="M12 4.5V19M6.5 13.5 12 19l5.5-5.5"/>',
  humidity: '<path d="M12 3.2c3.2 3.7 5.6 6.7 5.6 9.5a5.6 5.6 0 0 1-11.2 0c0-2.8 2.4-5.8 5.6-9.5Z"/>',
  wind: '<path d="M3 8.5h11a3 3 0 1 0-3-3M3 12.5h15a3 3 0 1 1-3 3M3 16.5h7.5"/>',
};

function renderReviewWeather(weather, error) {
  reviewWeatherSectionEl.hidden = !weather && !error;
  if (reviewWeatherSectionEl.hidden) return;
  if (error) {
    reviewWeatherEl.innerHTML = `<div class="empty">Couldn't load weather: ${escapeHtml(error)}</div>`;
    return;
  }
  const glyph = weatherGlyphType(weather);
  const num = (v, suffix) => (Number.isFinite(v) ? `${v}${suffix}` : "—");
  reviewWeatherEl.innerHTML = `
    <div class="review-weather">
      <span class="review-weather-stat cond" data-glyph="${glyph}">
        ${weatherSvg(WEATHER_SVG[glyph])}<span class="cond-val"></span>
      </span>
      <span class="review-weather-stat hi" title="High">
        ${weatherSvg(WEATHER_STAT_SVG.hi)}<span class="hi-val"></span>
      </span>
      <span class="review-weather-stat lo" title="Low">
        ${weatherSvg(WEATHER_STAT_SVG.lo)}<span class="lo-val"></span>
      </span>
      <span class="review-weather-stat humidity" title="Humidity">
        ${weatherSvg(WEATHER_STAT_SVG.humidity)}<span class="humidity-val"></span>
      </span>
      <span class="review-weather-stat wind" title="Wind">
        ${weatherSvg(WEATHER_STAT_SVG.wind)}<span class="wind-val"></span>
      </span>
    </div>
    <div class="review-weather-alert" hidden></div>
  `;
  const q = (sel) => reviewWeatherEl.querySelector(sel);
  q(".cond-val").textContent = weather.conditions;
  q(".hi-val").textContent = num(weather.high, "°");
  q(".lo-val").textContent = num(weather.low, "°");
  q(".humidity-val").textContent = num(weather.humidity, "%");
  q(".wind-val").textContent = num(Number.isFinite(weather.wind) ? Math.round(weather.wind) : NaN, " mph");
  if (weather.alerts) {
    const alertEl = q(".review-weather-alert");
    alertEl.hidden = false;
    alertEl.textContent = weather.alerts;
  }
}

function renderReview() {
  if (!reviewData) return;
  renderReviewAllDay(reviewData.timeline?.allDay || []);
  renderReviewViz();


  renderReviewWeather(reviewData.weather, reviewData.errors?.weather);

  renderReviewExpenses(reviewData.expenses, reviewData.errors?.expenses);
}

export async function loadReview(date) {
  // An add panel left open on the way out is still dated to the day we left.
  reviewDate = date;
  reviewDateInput.value = date;
  try {
    const res = await fetch(`/api/review?date=${encodeURIComponent(date)}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (reviewDate !== date) return; // a newer day was requested while this was in flight
    reviewData = data;
    renderReview();
  } catch (err) {
    reviewData = null;
    reviewVizEl.hidden = true;
    reviewTimelineEmptyEl.hidden = false;
    reviewTimelineEmptyEl.textContent = `Failed to load: ${err.message}`;
  }
}

reviewOrientationBtn.addEventListener("click", () => {
  reviewOrientation = reviewOrientation === "horizontal" ? "vertical" : "horizontal";
  applyReviewOrientation();
  renderReviewViz();
});

reviewPrevBtn.addEventListener("click", () => loadReview(isoWithOffset(reviewDate || todayLocalISO(), -1)));
reviewNextBtn.addEventListener("click", () => loadReview(isoWithOffset(reviewDate || todayLocalISO(), 1)));
reviewTodayBtn.addEventListener("click", () => loadReview(todayLocalISO()));
reviewDateInput.addEventListener("change", () => {
  if (reviewDateInput.value) loadReview(reviewDateInput.value);
});
