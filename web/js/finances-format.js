// The Finances tab's markup, as pure functions of /api/finances data. No DOM —
// test/web-finances.test.js covers it under node; web/js/finances.js puts it on screen.
import { escapeHtml, fmtMoney } from "./format.js";

export function renderFinMonth(month) {
  const netClass = month.net >= 0 ? "fin-positive" : "fin-negative";
  let html = `<div class="fin-month">`;
  html += `<div class="fin-month-header">`;
  html += `<div class="fin-month-label">${escapeHtml(month.label)}</div>`;
  html += `<div class="fin-month-range">${escapeHtml(month.dateRange)}</div>`;
  html += `</div>`;

  // Summary stats
  html += `<div class="fin-summary-row">`;
  html += `<div class="fin-stat"><div class="fin-stat-label">Income</div><div class="fin-stat-val fin-positive">${fmtMoney(month.totalIncome)}</div></div>`;
  html += `<div class="fin-stat"><div class="fin-stat-label">Expenses</div><div class="fin-stat-val">${fmtMoney(month.totalExpenses)}</div></div>`;
  html += `<div class="fin-stat"><div class="fin-stat-label">Net</div><div class="fin-stat-val ${netClass}">${fmtMoney(month.net)}</div></div>`;
  html += `</div>`;

  // Income section
  if (month.income.length) {
    html += `<div class="fin-section">`;
    html += `<div class="fin-section-label">Income</div>`;
    for (const item of month.income) {
      html += `<div class="fin-line fin-income-line"><span class="fin-line-name">${escapeHtml(item.name)}</span><span class="fin-line-amount">${fmtMoney(item.total)}</span></div>`;
    }
    html += `<div class="fin-line fin-line-total"><span class="fin-line-name">Total Income</span><span class="fin-line-amount">${fmtMoney(month.totalIncome)}</span></div>`;
    html += `</div>`;
  }

  // Expenses section
  if (month.expenses.length) {
    html += `<div class="fin-section">`;
    html += `<div class="fin-section-label">Expenses</div>`;
    for (const item of month.expenses) {
      html += `<div class="fin-line"><span class="fin-line-name">${escapeHtml(item.name)}</span><span class="fin-line-amount">${fmtMoney(item.total)}</span></div>`;
    }
    html += `<div class="fin-line fin-line-total"><span class="fin-line-name">Total Expenses</span><span class="fin-line-amount">${fmtMoney(month.totalExpenses)}</span></div>`;
    html += `</div>`;
  }

  html += `</div>`;
  return html;
}

/** The header count: "3 mo", or "" with no months. */
export function financesCountLabel(months) {
  return months.length ? `${months.length} mo` : "";
}

/** The whole list: every month, or the empty-state message. */
export function renderFinancesHtml(months) {
  if (months.length === 0) return `<div class="empty">No finance data found.</div>`;
  return months.map(renderFinMonth).join("");
}
