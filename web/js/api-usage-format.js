// The API Usage tab's markup, as pure functions of /api/api-usage data. No DOM —
// test/web-api-usage.test.js covers it under node; web/js/api-usage.js puts it on screen.
import { escapeHtml } from "./format.js";

/** Cents as "12.34" (no dollar sign). */
export function centsToDollars(cents) {
  return (cents / 100).toFixed(2);
}

/**
 * Lay out a usage response for one month. `selectedMonth` (YYYY-MM) falls back
 * to the latest month when it's unset or not in the data.
 * Returns { selectedMonth, countLabel, html }.
 */
export function renderApiUsageHtml(data, selectedMonth) {
  const { months, currentMonthCents } = data;
  const sortedAsc = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const currentMonth = sortedAsc[sortedAsc.length - 1];
  if (!selectedMonth || !sortedAsc.find(m => m.month === selectedMonth)) {
    selectedMonth = currentMonth ? currentMonth.month : null;
  }
  const selected = sortedAsc.find(m => m.month === selectedMonth) || currentMonth;
  const countLabel = `$${centsToDollars(currentMonthCents)}`;

  if (!selected) {
    return { selectedMonth, countLabel, html: `<div class="empty">No usage data.</div>` };
  }

  const days = selected.days || [];
  const selectedTotal = centsToDollars(selected.totalCents);
  const isCurrent = selected.month === (currentMonth && currentMonth.month);

  let html = "";

  // Selected month summary
  html += `<div class="api-summary">`;
  html += `<div class="api-summary-label">${escapeHtml(selected.label)}${isCurrent ? "" : " (historical)"}</div>`;
  html += `<div class="api-summary-total">$${selectedTotal}</div>`;
  html += `</div>`;

  // Daily chart
  if (days.length) {
    const maxCents = Math.max(...days.map(d => d.cents), 1);
    html += `<div class="api-section-label">Daily Breakdown</div>`;
    html += `<div class="api-chart">`;
    for (const day of days) {
      const dollars = centsToDollars(day.cents);
      const pct = (day.cents / maxCents) * 100;
      const dayNum = new Date(day.date + "T12:00:00Z").getUTCDate();
      const dayLabel = new Date(day.date + "T12:00:00Z").toLocaleDateString([], { weekday: "short" });
      html += `<div class="api-bar-col" title="${day.date}: $${dollars}">`;
      html += `<div class="api-bar-val">$${dollars}</div>`;
      html += `<div class="api-bar-track"><div class="api-bar-fill" style="height:${Math.max(pct, 2)}%"></div></div>`;
      html += `<div class="api-bar-label">${dayNum}</div>`;
      html += `<div class="api-bar-day">${dayLabel}</div>`;
      html += `</div>`;
    }
    html += `</div>`;
  }

  // Monthly history (descending) — clickable
  const historyMonths = sortedAsc.filter(m => m.totalCents > 0).slice().reverse();
  if (historyMonths.length) {
    const maxMonthCents = Math.max(...historyMonths.map(m => m.totalCents), 1);
    html += `<div class="api-section-label">Monthly History</div>`;
    html += `<div class="api-history">`;
    for (const m of historyMonths) {
      const dollars = centsToDollars(m.totalCents);
      const pct = (m.totalCents / maxMonthCents) * 100;
      const sel = m.month === selected.month ? " selected" : "";
      html += `<div class="api-history-row clickable${sel}" data-month="${escapeHtml(m.month)}" role="button" tabindex="0" title="View daily breakdown for ${escapeHtml(m.label)}">`;
      html += `<div class="api-history-label">${m.label}</div>`;
      html += `<div class="api-history-bar-wrap"><div class="api-history-bar" style="width:${Math.max(pct, 2)}%"></div></div>`;
      html += `<div class="api-history-val">$${dollars}</div>`;
      html += `</div>`;
    }
    html += `</div>`;
  }

  return { selectedMonth, countLabel, html };
}
