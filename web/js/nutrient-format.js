// Pure helpers for the nutrition tabs (Food, Groups, Meal Log) and Health: column
// labels, number formatting, and the quantity arithmetic behind a food's − / +
// stepper. No DOM access, so node --test covers them (test/web-nutrient-format.test.js).

// raw.csv's header carries units in parentheses, but a couple of columns ship
// without them. Filling them in here rather than editing the CSV keeps the fix
// alive across re-exports from nutrition.xlsm. (Calories is deliberately
// absent — it is its own unit.)
const IMPLIED_UNITS = { Creatine: "g" };

export function splitMetricLabel(header) {
  const m = header.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (m) return { label: m[1].trim(), units: m[2].trim() };
  const label = header.trim();
  return { label, units: IMPLIED_UNITS[label] || "" };
}

export function nutritionGroupOf(label) {
  if (/^vitamin/i.test(label)) return "Vitamins";
  if (/^(calcium|iron|magnesium|potassium|zinc|selenium|manganese|phosphorus|copper|iodine|sodium)$/i.test(label)) return "Minerals";
  if (/fat|omega|cholesterol/i.test(label)) return "Fats";
  if (/^(calories|carbs|protein|sugar|added sugar|fructose|fiber)$/i.test(label)) return "Macros";
  return "Other";
}
export const NUTRITION_GROUP_ORDER = ["Macros", "Fats", "Vitamins", "Minerals", "Other"];

// What a cell shows when there's no figure for it — a blank in one of the daily
// rows, or a row the table has lost. Distinct from "0", which is a figure.
export const NO_VALUE = "—";

// Trim float noise without lying about small trace amounts (0.001 mg is real).
export function fmtNutrient(n) {
  if (!Number.isFinite(n)) return NO_VALUE;
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 100) return String(Math.round(n));
  if (abs >= 10) return String(Math.round(n * 10) / 10);
  if (abs >= 1) return String(Math.round(n * 100) / 100);
  return String(parseFloat(n.toPrecision(2)));
}

/** One row's contribution at a quantity — a food in a group, a group in a day. */
export function scaledValues(cols, values, qty) {
  if (!values) return null;
  const out = {};
  for (const c of cols) out[c.key] = (values[c.key] || 0) * qty;
  return out;
}

/** A food's contribution to a group — its per-serving values times the quantity. */
export function scaledFoodValues(cols, food, qty) {
  return scaledValues(cols, food?.values, qty);
}

const DECIMAL = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const FRACTION = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/;

/**
 * A food's serving size as a positive number: a plain decimal ("40", "0.5") or
 * a simple fraction with an optional whole part ("1/2", "1 1/2"). Anything else
 * ("", "0", "1/0", "a/b", "40g") is null, meaning the amount can't be scaled, so
 * the stepper falls back to counting servings.
 */
export function servingSizeOf(food) {
  return parseServingSize(food?.servingSize);
}

/**
 * The parsing behind servingSizeOf, for a bare size value (a CSV cell, a form
 * field): a positive number, or null when the size can't be scaled by.
 */
export function parseServingSize(value) {
  const text = String(value ?? "").trim();
  let size = NaN;
  if (DECIMAL.test(text)) {
    size = Number(text);
  } else {
    const m = FRACTION.exec(text);
    if (m && Number(m[3]) > 0) size = Number(m[1] || 0) + Number(m[2]) / Number(m[3]);
  }
  return Number.isFinite(size) && size > 0 ? size : null;
}

// Steps are chosen in the food's own unit (5 g, 2 oz, 0.25 cup) rather than as
// a fraction of a serving, which would land on amounts like 6.25 g.
const AMOUNT_STEPS = [0.25, 0.5, 1, 2, 5, 10, 25, 50, 100];

// Units that measure an amount. Anything else counts things — eggs, slices,
// scoops, pills — and a quarter of an egg white isn't something you'd measure
// out, so those step by whole units however small the serving is.
const MEASURE_UNITS = new Set([
  "g", "kg", "mg", "oz", "fl oz", "lb", "lbs", "ml", "l",
  "cup", "cups", "tbsp", "tsp", "qt", "pt",
]);

/**
 * The largest tidy increment that doesn't overshoot a quarter of a serving —
 * floored at one whole unit for the things that are counted rather than
 * measured. A 40-drop serving still steps by 10; a 1-egg-white one steps by 1.
 */
export function amountStep(size, unit = "") {
  let step = AMOUNT_STEPS[0];
  for (const s of AMOUNT_STEPS) if (s <= size / 4) step = s;
  if (!MEASURE_UNITS.has(String(unit).trim().toLowerCase())) step = Math.max(1, step);
  return step;
}

/** Groups store servings, so every amount edit converts back through the size. */
export function qtyFromAmount(amount, size) {
  if (!Number.isFinite(amount) || amount <= 0) return 1;
  return Math.round((amount / size) * 10000) / 10000;
}

// Stepping snaps to multiples of the step, so a hand-typed 31.3 g settles onto
// 35 / 30 / 25 rather than carrying its remainder forever.
export function steppedAmount(current, step) {
  const next = Math.round((current + step) / Math.abs(step)) * Math.abs(step);
  return Math.max(Math.abs(step), Math.round(next * 1000) / 1000);
}

/**
 * One press of a food's − or +, as a new quantity in servings. Everywhere a
 * food's amount can be stepped — both tables and the group builder — steps
 * through here, so 25 g means 25 g wherever you happen to be editing it. A food
 * whose serving size isn't a number can't be scaled, so it counts servings.
 */
export function steppedQty(food, qty, dir) {
  const size = servingSizeOf(food);
  if (!size) return Math.max(0.25, Math.round((qty + 0.25 * dir) * 100) / 100);
  return qtyFromAmount(steppedAmount(size * qty, amountStep(size, food.servingUnit) * dir), size);
}

/** The same, for an amount typed straight into the box. */
export function typedQty(food, value) {
  const size = servingSizeOf(food);
  const v = parseFloat(value);
  if (size) return qtyFromAmount(v, size);
  return Math.max(0.25, Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 1);
}

/**
 * An `input` event that is a pick from the `datalist` popup rather than typing.
 *
 * The add rows can't wait for `change`: a browser only fires that once the box
 * is left, so choosing a food from the list sat there looking as though the pick
 * hadn't landed until you clicked away. A replacement made by autocomplete
 * reports itself as `insertReplacementText` — typing is `insertText` — and the
 * blank case covers the browsers that send no inputType at all.
 */
export function isDatalistPick(e) {
  return !e.inputType || e.inputType === "insertReplacementText";
}
