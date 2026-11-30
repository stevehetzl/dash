import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatRange,
  healthPanelTitle,
  isInRange,
  parseHealthRange,
  parseHealthSeries,
  parseLabValue,
} from "../web/js/health-format.js";

test("parseLabValue reads the number, past a comparison sign", () => {
  assert.equal(parseLabValue("5.4"), 5.4);
  assert.equal(parseLabValue(" <0.5 "), 0.5);
  assert.equal(parseLabValue(">= 60"), 60);
  assert.equal(parseLabValue("≈3"), 3);
  assert.equal(parseLabValue("-2"), -2);
  assert.equal(parseLabValue("pending"), null);
  assert.equal(parseLabValue(""), null);
  assert.equal(parseLabValue(null), null);
});

test("parseHealthRange reads a span, a ceiling or a floor", () => {
  assert.deepEqual(parseHealthRange("70-99"), { min: 70, max: 99 });
  assert.deepEqual(parseHealthRange("3.5 - 5.0"), { min: 3.5, max: 5 });
  assert.deepEqual(parseHealthRange("<200"), { max: 200 });
  assert.deepEqual(parseHealthRange("<= 5.7"), { max: 5.7 });
  assert.deepEqual(parseHealthRange(">40"), { min: 40 });
  assert.equal(parseHealthRange("negative"), null);
  assert.equal(parseHealthRange(""), null);
});

test("isInRange and formatRange", () => {
  assert.equal(isInRange(80, { min: 70, max: 99 }), true);
  assert.equal(isInRange(100, { min: 70, max: 99 }), false);
  assert.equal(isInRange(60, { min: 70 }), false);
  assert.equal(isInRange(60, null), true);
  assert.equal(isInRange(null, { max: 1 }), true);
  assert.equal(formatRange({ min: 70, max: 99 }), "70–99");
  assert.equal(formatRange({ max: 200 }), "<200");
  assert.equal(formatRange({ min: 40 }), ">40");
  assert.equal(formatRange(null), "");
});

test("healthPanelTitle turns a file name into a title", () => {
  assert.equal(healthPanelTitle("lipid-panel.csv"), "Lipid Panel");
  assert.equal(healthPanelTitle("cbc_basic.CSV"), "Cbc Basic");
});

test("parseHealthSeries reads one series per metric, oldest first, with the range row", () => {
  const csv = [
    "date,Glucose (mg/dL),LDL (mg/dL),Notes",
    "normal_range,70-99,<100,",
    "2026-03-01,92,,fasting",
    "2025-09-01,101,120,",
    "not a date,50,50,",
  ].join("\n");
  const series = parseHealthSeries(csv);
  assert.equal(series.length, 2);
  assert.deepEqual(series[0].meta, { label: "Glucose", units: "mg/dL" });
  assert.deepEqual(series[0].range, { min: 70, max: 99 });
  assert.deepEqual(series[0].points.map((p) => p.v), [101, 92]);
  assert.ok(series[0].points[0].t < series[0].points[1].t);
  assert.deepEqual(series[1].meta, { label: "LDL", units: "mg/dL" });
  assert.deepEqual(series[1].range, { max: 100 });
  assert.deepEqual(series[1].points.map((p) => p.v), [120]);
});

test("parseHealthSeries without a range row, and with nothing to chart", () => {
  const series = parseHealthSeries("date,HbA1c (%)\n2026-01-01,5.4");
  assert.equal(series.length, 1);
  assert.equal(series[0].range, null);
  assert.deepEqual(parseHealthSeries("date,HbA1c (%)"), []);
  assert.deepEqual(parseHealthSeries("date,HbA1c (%)\nnormal_range,<5.7"), []);
});
