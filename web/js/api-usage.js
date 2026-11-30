// ── API Usage ────────────────────────────────────────
// Spend per day and per month. The markup is built in api-usage-format.js;
// this module fetches, puts it on screen and handles picking a month.
// setTab (nav.js) calls loadApiUsage.
import { escapeHtml } from "./format.js";
import { renderApiUsageHtml } from "./api-usage-format.js";

const apiUsageContentEl = document.getElementById("api-usage-content");
const apiUsageCountEl = document.getElementById("api-usage-count");
let apiUsageLastFetched = 0;
let apiUsageData = null;
let apiUsageSelectedMonth = null; // YYYY-MM, defaults to current

function renderApiUsage(data) {
  apiUsageData = data;
  const { selectedMonth, countLabel, html } = renderApiUsageHtml(data, apiUsageSelectedMonth);
  apiUsageSelectedMonth = selectedMonth;
  apiUsageCountEl.textContent = countLabel;
  apiUsageContentEl.innerHTML = html;

  apiUsageContentEl.querySelectorAll(".api-history-row[data-month]").forEach((row) => {
    const select = () => {
      apiUsageSelectedMonth = row.dataset.month;
      renderApiUsage(apiUsageData);
    };
    row.addEventListener("click", select);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(); }
    });
  });
}

export async function loadApiUsage() {
  if (Date.now() - apiUsageLastFetched < 120_000 && apiUsageContentEl.querySelector(".api-summary")) return;
  if (!apiUsageContentEl.querySelector(".api-summary")) {
    apiUsageContentEl.innerHTML = `<div class="empty">Loading…</div>`;
  }
  try {
    const res = await fetch("/api/api-usage", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    apiUsageLastFetched = Date.now();
    renderApiUsage(data);
  } catch (err) {
    apiUsageContentEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}
