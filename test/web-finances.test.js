import { test } from "node:test";
import assert from "node:assert/strict";
import { renderFinMonth, financesCountLabel, renderFinancesHtml } from "../web/js/finances-format.js";

const month = (fields) => ({
  label: "November 2026",
  dateRange: "Nov 1 – Nov 30",
  totalIncome: 1000,
  totalExpenses: 400,
  net: 600,
  income: [{ name: "Salary", total: 1000 }],
  expenses: [{ name: "Groceries", total: 400 }],
  ...fields,
});

test("financesCountLabel counts months, and is empty with none", () => {
  assert.equal(financesCountLabel([]), "");
  assert.equal(financesCountLabel([month(), month()]), "2 mo");
});

test("renderFinancesHtml shows the empty state with no months", () => {
  assert.equal(renderFinancesHtml([]), `<div class="empty">No finance data found.</div>`);
});

test("renderFinancesHtml renders one block per month", () => {
  const html = renderFinancesHtml([month(), month({ label: "October 2026" })]);
  assert.equal(html.match(/class="fin-month"/g).length, 2);
  assert.match(html, /October 2026/);
});

test("renderFinMonth marks a positive net positive and a negative one negative", () => {
  assert.match(renderFinMonth(month()), /fin-stat-val fin-positive">\$600/);
  assert.match(renderFinMonth(month({ net: -50 })), /fin-stat-val fin-negative">/);
  assert.match(renderFinMonth(month({ net: 0 })), /fin-stat-val fin-positive">\$0/);
});

test("renderFinMonth lists income and expense lines with totals", () => {
  const html = renderFinMonth(month());
  assert.match(html, /fin-income-line"><span class="fin-line-name">Salary<\/span>/);
  assert.match(html, /Groceries/);
  assert.match(html, /Total Income/);
  assert.match(html, /Total Expenses/);
});

test("renderFinMonth leaves out empty sections", () => {
  const html = renderFinMonth(month({ income: [], expenses: [] }));
  assert.doesNotMatch(html, /fin-section/);
});

test("renderFinMonth escapes names and labels", () => {
  const html = renderFinMonth(month({ label: "<b>", expenses: [{ name: "A & B", total: 1 }] }));
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /A &amp; B/);
  assert.doesNotMatch(html, /<b>/);
});
