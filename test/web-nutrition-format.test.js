import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TARGETS_ROW_NAMES,
  compareValues,
  findCompareRecord,
  findTargetItem,
  foodRebaseFactor,
  parseNutritionCsv,
  renderMacroBar,
} from "../web/js/nutrition-format.js";

const CSV = [
  "Item,Serving Size,Serving Unit,Servings,Calories,Carbs (g),Protein (g),Fat (g),Fiber (g),Sodium (mg),Vitamin K (mcg)",
  "Oats,40,g,1,150,27,5,3,4,0,",
  "Daily Nutrition Target,1,day,,2000,250,150,70,30,2300,",
  ",,,,,,,,,,",
  "Egg,1,large,1,70,0,6,5,0,70,0.3",
].join("\n");

test("parseNutritionCsv reads the nutrient columns and one item per named row", () => {
  const { cols, items } = parseNutritionCsv(CSV);
  assert.deepEqual(cols.map((c) => c.label), ["Calories", "Carbs", "Protein", "Fat", "Fiber", "Sodium", "Vitamin K"]);
  assert.equal(cols[1].units, "g");
  assert.equal(cols[6].group, "Vitamins");
  assert.deepEqual(items.map((i) => i.name), ["Oats", "Daily Nutrition Target", "Egg"]);
  const oats = items[0];
  assert.equal(oats.size, "40");
  assert.equal(oats.unit, "g");
  assert.equal(oats.calories, 150);
  assert.equal(oats.carbs, 27);
  assert.equal(oats.values[4], 150);
});

test("parseNutritionCsv: a blank in a daily row is null, in a food it's 0", () => {
  const { items } = parseNutritionCsv(CSV);
  const vitaminK = 10;
  assert.equal(items[0].values[vitaminK], 0);
  assert.equal(items[1].values[vitaminK], null);
  assert.equal(items[2].values[vitaminK], 0.3);
});

test("parseNutritionCsv follows renamed daily rows", () => {
  const renamed = { ...DEFAULT_TARGETS_ROW_NAMES, item: "Oats" };
  const { items } = parseNutritionCsv(CSV, renamed);
  assert.equal(items[0].values[10], null);
});

test("parseNutritionCsv with no data rows", () => {
  assert.deepEqual(parseNutritionCsv("Item,Calories"), { cols: [], items: [] });
});

test("findTargetItem finds a role's row by name, case-insensitively", () => {
  const { items } = parseNutritionCsv(CSV);
  assert.equal(findTargetItem(items, { item: "daily nutrition target" }).name, "Daily Nutrition Target");
  assert.equal(findTargetItem(items, DEFAULT_TARGETS_ROW_NAMES, "min"), undefined);
  assert.equal(findTargetItem(items, { item: "" }), undefined);
});

test("renderMacroBar splits macro calories into segments", () => {
  const html = renderMacroBar({ carbs: 10, protein: 10, fat: 0 });
  assert.match(html, /data-macro="carbs" style="flex:50\.000"/);
  assert.match(html, /data-macro="protein" style="flex:50\.000"/);
  assert.doesNotMatch(html, /data-macro="fat"/);
  assert.match(renderMacroBar({ carbs: 0, protein: 0, fat: 0 }), /nutrition-bar-empty/);
});

const cols = [{ i: 4, label: "Calories" }, { i: 5, label: "Carbs" }];

test("foodRebaseFactor: same unit scales by the sizes, or not at all", () => {
  const item = { size: "8", unit: "oz", values: { 4: 100, 5: 10 } };
  assert.deepEqual(foodRebaseFactor(item, { "Serving Size": 16, "Serving Unit": "OZ" }, {}, cols), { factor: 0.5, exact: true });
  assert.equal(foodRebaseFactor(item, { "Serving Size": 8, "Serving Unit": "oz" }, {}, cols), null);
  assert.equal(foodRebaseFactor({ ...item, size: "" }, { "Serving Size": 2, "Serving Unit": "oz" }, {}, cols), null);
});

test("foodRebaseFactor: reads sizes the way servingSizeOf does", () => {
  const item = { size: "1/2", unit: "cup", values: { 4: 100, 5: 10 } };
  assert.deepEqual(foodRebaseFactor(item, { "Serving Size": "1", "Serving Unit": "cup" }, {}, cols), { factor: 0.5, exact: true });
  assert.deepEqual(foodRebaseFactor({ ...item, size: "1 1/2" }, { "Serving Size": "3", "Serving Unit": "cup" }, {}, cols), {
    factor: 0.5, exact: true,
  });
  // "1/2" and "0.5" are the same size, so there's nothing to rebase.
  assert.equal(foodRebaseFactor(item, { "Serving Size": "0.5", "Serving Unit": "cup" }, {}, cols), null);
  // Sizes servingSizeOf returns null for are unscalable on either side.
  assert.equal(foodRebaseFactor({ ...item, size: "40g" }, { "Serving Size": "80", "Serving Unit": "cup" }, {}, cols), null);
  assert.equal(foodRebaseFactor(item, { "Serving Size": "1/0", "Serving Unit": "cup" }, {}, cols), null);
  assert.equal(foodRebaseFactor(item, { "Serving Size": "a/b", "Serving Unit": "cup" }, {}, cols), null);
});

test("foodRebaseFactor: a changed unit matches on calories first", () => {
  const item = { size: "8", unit: "oz", values: { 4: 100, 5: 10 } };
  const next = { "Serving Size": 1, "Serving Unit": "bag" };
  assert.deepEqual(foodRebaseFactor(item, next, { 4: 200, 5: 40 }, [...cols].reverse()), {
    factor: 0.5, exact: false, ruler: "Calories",
  });
  // No calories on one side: the next nutrient present on both does.
  assert.deepEqual(foodRebaseFactor(item, next, { 4: 0, 5: 20 }, cols), { factor: 0.5, exact: false, ruler: "Carbs" });
  assert.deepEqual(foodRebaseFactor(item, next, {}, cols), { factor: null });
});

test("compareValues remaps header-keyed totals onto column keys", () => {
  const tableCols = [{ key: 4, raw: "Calories" }, { key: 5, raw: "Carbs (g)" }];
  assert.deepEqual(compareValues(tableCols, { Calories: 500 }), { 4: 500, 5: 0 });
  assert.equal(compareValues(tableCols, null), null);
});

test("findCompareRecord looks up a group or a log by its prefixed id", () => {
  const data = { logs: [{ id: "a:b", name: "Monday" }], groups: [{ id: "g1", name: "Breakfast" }] };
  assert.equal(findCompareRecord("log:a:b", data).name, "Monday");
  assert.equal(findCompareRecord("group:g1", data).name, "Breakfast");
  assert.equal(findCompareRecord("group:nope", data), null);
  assert.equal(findCompareRecord("", data), null);
  assert.equal(findCompareRecord("log:x", {}), null);
});
