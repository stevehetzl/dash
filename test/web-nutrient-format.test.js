import { test } from "node:test";
import assert from "node:assert/strict";
import {
  splitMetricLabel,
  nutritionGroupOf,
  NO_VALUE,
  fmtNutrient,
  scaledValues,
  scaledFoodValues,
  servingSizeOf,
  amountStep,
  qtyFromAmount,
  steppedAmount,
  steppedQty,
  typedQty,
  isDatalistPick,
} from "../web/js/nutrient-format.js";

test("splitMetricLabel takes units from the parentheses, or fills in implied ones", () => {
  assert.deepEqual(splitMetricLabel("Carbs (g)"), { label: "Carbs", units: "g" });
  assert.deepEqual(splitMetricLabel("Vitamin C (mg) "), { label: "Vitamin C", units: "mg" });
  assert.deepEqual(splitMetricLabel("Creatine"), { label: "Creatine", units: "g" });
  assert.deepEqual(splitMetricLabel("Calories"), { label: "Calories", units: "" });
});

test("nutritionGroupOf sorts a label into its group", () => {
  assert.equal(nutritionGroupOf("Vitamin C"), "Vitamins");
  assert.equal(nutritionGroupOf("Sodium"), "Minerals");
  assert.equal(nutritionGroupOf("Saturated Fat"), "Fats");
  assert.equal(nutritionGroupOf("Protein"), "Macros");
  assert.equal(nutritionGroupOf("Caffeine"), "Other");
});

test("fmtNutrient trims float noise but keeps trace amounts", () => {
  assert.equal(fmtNutrient(NaN), NO_VALUE);
  assert.equal(fmtNutrient(undefined), NO_VALUE);
  assert.equal(fmtNutrient(0), "0");
  assert.equal(fmtNutrient(123.6), "124");
  assert.equal(fmtNutrient(12.34), "12.3");
  assert.equal(fmtNutrient(1.234), "1.23");
  assert.equal(fmtNutrient(0.001234), "0.0012");
  assert.equal(fmtNutrient(-12.34), "-12.3");
});

test("scaledValues multiplies every column, treating a missing one as 0", () => {
  const cols = [{ key: "a" }, { key: "b" }];
  assert.deepEqual(scaledValues(cols, { a: 2 }, 3), { a: 6, b: 0 });
  assert.equal(scaledValues(cols, null, 3), null);
  assert.deepEqual(scaledFoodValues(cols, { values: { a: 1, b: 4 } }, 0.5), { a: 0.5, b: 2 });
  assert.equal(scaledFoodValues(cols, undefined, 2), null);
});

test("servingSizeOf is a positive number or null", () => {
  assert.equal(servingSizeOf({ servingSize: "40" }), 40);
  assert.equal(servingSizeOf({ servingSize: "" }), null);
  assert.equal(servingSizeOf({ servingSize: "0" }), null);
  assert.equal(servingSizeOf(null), null);
  assert.equal(servingSizeOf({ servingSize: 1.5 }), 1.5);
  assert.equal(servingSizeOf({ servingSize: " 0.25 " }), 0.25);
});

test("servingSizeOf parses simple fractions and rejects anything else", () => {
  assert.equal(servingSizeOf({ servingSize: "1/2" }), 0.5);
  assert.equal(servingSizeOf({ servingSize: "3/4" }), 0.75);
  assert.equal(servingSizeOf({ servingSize: "1 1/2" }), 1.5);
  assert.equal(servingSizeOf({ servingSize: " 2  1/4 " }), 2.25);
  assert.equal(servingSizeOf({ servingSize: "1/0" }), null);
  assert.equal(servingSizeOf({ servingSize: "0/3" }), null);
  assert.equal(servingSizeOf({ servingSize: "a/b" }), null);
  assert.equal(servingSizeOf({ servingSize: "1/2/3" }), null);
  assert.equal(servingSizeOf({ servingSize: "1.5/2" }), null);
  assert.equal(servingSizeOf({ servingSize: "about 2" }), null);
  assert.equal(servingSizeOf({ servingSize: "40g" }), null);
});

test("amountStep picks a tidy step, whole units for counted things", () => {
  assert.equal(amountStep(40, "g"), 10);
  assert.equal(amountStep(100, "g"), 25);
  assert.equal(amountStep(1, "cup"), 0.25);
  assert.equal(amountStep(1, "egg"), 1);
  assert.equal(amountStep(40, " G "), 10);
});

test("qtyFromAmount converts an amount back to servings", () => {
  assert.equal(qtyFromAmount(50, 40), 1.25);
  assert.equal(qtyFromAmount(0, 40), 1);
  assert.equal(qtyFromAmount(NaN, 40), 1);
});

test("steppedAmount snaps to multiples of the step and never goes below one", () => {
  assert.equal(steppedAmount(31.3, 5), 35);
  assert.equal(steppedAmount(31.3, -5), 25);
  assert.equal(steppedAmount(5, -5), 5);
});

test("steppedQty steps in the food's unit, or in quarter servings without a size", () => {
  const oats = { servingSize: "40", servingUnit: "g" };
  assert.equal(steppedQty(oats, 1, 1), 1.25);
  assert.equal(steppedQty(oats, 1, -1), 0.75);
  const pie = { servingSize: "", servingUnit: "slice" };
  assert.equal(steppedQty(pie, 1, 1), 1.25);
  assert.equal(steppedQty(pie, 0.25, -1), 0.25);
});

test("typedQty reads an amount when the food has a size, servings otherwise", () => {
  assert.equal(typedQty({ servingSize: "40" }, "20"), 0.5);
  assert.equal(typedQty({ servingSize: "" }, "2"), 2);
  assert.equal(typedQty({ servingSize: "" }, "abc"), 1);
});

test("isDatalistPick tells a pick from the list apart from typing", () => {
  assert.equal(isDatalistPick({}), true);
  assert.equal(isDatalistPick({ inputType: "insertReplacementText" }), true);
  assert.equal(isDatalistPick({ inputType: "insertText" }), false);
});
