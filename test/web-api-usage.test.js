import { test } from "node:test";
import assert from "node:assert/strict";
import { centsToDollars, renderApiUsageHtml } from "../web/js/api-usage-format.js";

const data = {
  currentMonthCents: 1234,
  // Out of order on purpose: the renderer sorts by month.
  months: [
    { month: "2026-11", label: "November 2026", totalCents: 1234, days: [
      { date: "2026-11-01", cents: 1000 },
      { date: "2026-11-02", cents: 234 },
    ] },
    { month: "2026-09", label: "September 2026", totalCents: 0, days: [] },
    { month: "2026-10", label: "October 2026", totalCents: 500, days: [{ date: "2026-10-05", cents: 500 }] },
  ],
};

test("centsToDollars formats with two decimals", () => {
  assert.equal(centsToDollars(0), "0.00");
  assert.equal(centsToDollars(1234), "12.34");
  assert.equal(centsToDollars(5), "0.05");
});

test("with no month picked it shows the latest one", () => {
  const out = renderApiUsageHtml(data, null);
  assert.equal(out.selectedMonth, "2026-11");
  assert.equal(out.countLabel, "$12.34");
  assert.match(out.html, /api-summary-label">November 2026<\/div>/);
  assert.match(out.html, /api-summary-total">\$12.34/);
});

test("an unknown month falls back to the latest one", () => {
  assert.equal(renderApiUsageHtml(data, "2020-01").selectedMonth, "2026-11");
});

test("an earlier month is marked historical and selected in the history", () => {
  const out = renderApiUsageHtml(data, "2026-10");
  assert.equal(out.selectedMonth, "2026-10");
  assert.equal(out.countLabel, "$12.34");
  assert.match(out.html, /October 2026 \(historical\)/);
  assert.match(out.html, /api-history-row clickable selected" data-month="2026-10"/);
  assert.match(out.html, /api-history-row clickable" data-month="2026-11"/);
});

test("the daily chart has a bar per day, the biggest at full height", () => {
  const { html } = renderApiUsageHtml(data, "2026-11");
  assert.equal(html.match(/class="api-bar-col"/g).length, 2);
  assert.match(html, /title="2026-11-01: \$10.00"/);
  assert.match(html, /height:100%/);
  assert.match(html, /api-bar-label">2</);
});

test("monthly history is newest first and skips months with no spend", () => {
  const { html } = renderApiUsageHtml(data, null);
  const order = [...html.matchAll(/data-month="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["2026-11", "2026-10"]);
});

test("with no months it shows the empty state", () => {
  const out = renderApiUsageHtml({ months: [], currentMonthCents: 0 }, null);
  assert.equal(out.selectedMonth, null);
  assert.equal(out.countLabel, "$0.00");
  assert.equal(out.html, `<div class="empty">No usage data.</div>`);
});
