// ── Finances ─────────────────────────────────────────
// Monthly income and expenses. The markup is built in finances-format.js;
// this module fetches and puts it on screen. setTab (nav.js) calls loadFinances.
import { escapeHtml } from "./format.js";
import { financesCountLabel, renderFinancesHtml } from "./finances-format.js";

const financesListEl = document.getElementById("finances-list");
const financesCountEl = document.getElementById("finances-count");
const financesSummaryEl = document.getElementById("finances-summary");
let financesLastFetched = 0;

function renderFinances(data) {
  const months = data.months || [];
  financesCountEl.textContent = financesCountLabel(months);
  financesSummaryEl.innerHTML = "";
  financesListEl.innerHTML = renderFinancesHtml(months);
}

export async function loadFinances() {
  if (Date.now() - financesLastFetched < 120_000 && financesListEl.querySelector(".fin-month")) return;
  if (!financesListEl.querySelector(".fin-month")) {
    financesListEl.innerHTML = `<div class="empty">Loading…</div>`;
  }
  try {
    const res = await fetch("/api/finances", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    financesLastFetched = Date.now();
    renderFinances(data);
  } catch (err) {
    financesListEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}
