// Pure helpers for the Nutrition (Food) tab (web/js/nutrition.js): reading
// raw.csv, the macro bar, and the arithmetic behind editing a food. No DOM, so
// node --test can cover them (test/web-nutrition-format.test.js).
import { escapeHtml } from "./format.js";
import { parseCsv } from "./csv.js";
import { fmtNutrient, nutritionGroupOf, parseServingSize, splitMetricLabel } from "./nutrient-format.js";

// The daily-goals rows in raw.csv: what a day aims at, and the floor and
// ceiling either side of it. All three are renameable, so these are only the
// starting values — /api/nutrition names the current ones in X-Targets-Item /
// -Min / -Max headers and loadNutrition takes them from there (TARGETS_ITEM and
// friends in src/nutrition.js).
export const DEFAULT_TARGETS_ROW_NAMES = Object.freeze({
  item: "Daily Nutrition Target",
  min: "Daily Nutrition Min",
  max: "Daily Nutrition Max",
});

// Atwater factors — used only to split a food's calories into macro shares.
export const KCAL_PER_G = { carbs: 4, protein: 4, fat: 9 };

/**
 * raw.csv as { cols, items }: `cols` are the nutrient columns (everything but
 * the item and its serving), `items` one per named row with its headline
 * numbers and `values` keyed by column index. `targetsRowNames` names the three
 * daily rows, whose blank cells read as null rather than 0.
 */
export function parseNutritionCsv(text, targetsRowNames = DEFAULT_TARGETS_ROW_NAMES) {
  const rows = parseCsv(text).filter((r) => r.some((c) => (c || "").trim() !== ""));
  if (rows.length < 2) return { cols: [], items: [] };
  const header = rows[0];
  const cols = header.map((h, i) => {
    const { label, units } = splitMetricLabel(h);
    return { i, raw: h, label, units, group: nutritionGroupOf(label) };
  });
  const byLabel = (name) => cols.find((c) => c.label.toLowerCase() === name.toLowerCase());
  const idx = {
    item: 0,
    size: byLabel("Serving Size")?.i,
    unit: byLabel("Serving Unit")?.i,
    servings: byLabel("Servings")?.i,
    calories: byLabel("Calories")?.i,
    carbs: byLabel("Carbs")?.i,
    protein: byLabel("Protein")?.i,
    fat: byLabel("Fat")?.i,
    fiber: byLabel("Fiber")?.i,
    sodium: byLabel("Sodium")?.i,
  };
  // Nutrient columns = everything except the identity/serving columns.
  const identity = new Set([idx.item, idx.size, idx.unit, idx.servings].filter((n) => n != null));
  const nutrientCols = cols.filter((c) => !identity.has(c.i));

  // A blank cell in one of the three daily rows is null rather than 0: there is
  // no figure for that nutrient, which is not the same as a target of zero
  // (trans fat's 0 is a real ceiling). Foods keep the 0 — a food with no vitamin
  // K has none, and every total that adds it up wants the number.
  const dailyRowNames = new Set(
    Object.values(targetsRowNames).filter(Boolean).map((n) => n.toLowerCase()),
  );

  const items = [];
  for (const r of rows.slice(1)) {
    const name = (r[idx.item] || "").trim();
    if (!name) continue;
    const blank = dailyRowNames.has(name.toLowerCase())
      ? (i) => i != null && (r[i] || "").trim() === ""
      : () => false;
    const num = (i) => {
      if (i == null) return 0;
      const v = parseFloat((r[i] || "").trim());
      return Number.isFinite(v) ? v : 0;
    };
    items.push({
      name,
      size: (r[idx.size] || "").trim(),
      unit: (r[idx.unit] || "").trim(),
      servings: (r[idx.servings] || "").trim(),
      calories: num(idx.calories),
      carbs: num(idx.carbs),
      protein: num(idx.protein),
      fat: num(idx.fat),
      fiber: num(idx.fiber),
      sodium: num(idx.sodium),
      values: Object.fromEntries(nutrientCols.map((c) => [c.i, blank(c.i) ? null : num(c.i)])),
    });
  }
  return { cols: nutrientCols, items };
}

/** The row playing one of the three daily roles ("item", "min", "max"), if it's there. */
export function findTargetItem(rows, targetsRowNames, role = "item") {
  const name = targetsRowNames[role];
  return name ? rows.find((it) => it.name.toLowerCase() === name.toLowerCase()) : undefined;
}

// Stacked proportional bar: each macro's share of the food's macro calories.
// 2px surface gaps separate the segments (no strokes), per the mark spec.
export function renderMacroBar(item) {
  const energy = {
    carbs: item.carbs * KCAL_PER_G.carbs,
    protein: item.protein * KCAL_PER_G.protein,
    fat: item.fat * KCAL_PER_G.fat,
  };
  const total = energy.carbs + energy.protein + energy.fat;
  if (total <= 0) return `<div class="nutrition-bar nutrition-bar-empty" title="No macronutrient calories"></div>`;
  const segs = ["carbs", "protein", "fat"]
    .filter((k) => energy[k] > 0)
    .map((k) => {
      const pct = (energy[k] / total) * 100;
      const label = k[0].toUpperCase() + k.slice(1);
      const tip = `${label}: ${fmtNutrient(item[k])} g · ${Math.round(energy[k])} cal · ${Math.round(pct)}%`;
      return `<div class="nutrition-seg" data-macro="${k}" style="flex:${pct.toFixed(3)}" title="${escapeHtml(tip)}"></div>`;
    })
    .join("");
  return `<div class="nutrition-bar">${segs}</div>`;
}

/**
 * How far a food's serving moved, as the factor every logged quantity has to be
 * multiplied by to still mean the amount it was logged as. Null when the
 * serving didn't move at all — a nutrient-only edit is a correction to the
 * food, and the days that ate it should feel it.
 *
 * Two ways to measure the move, because entries store a multiple of the serving
 * and nothing else:
 *   - Same unit: the sizes are directly comparable, so old ÷ new is exact.
 *   - Unit changed: oz and bags don't convert, but the nutrients do — if a bag
 *     carries twice the calories of the 8 oz it replaced, a bag is 16 oz. Only
 *     sound because the values are for the whole serving (see the CSV's rules).
 * `exact` says which of the two it was; `ruler` names the nutrient it matched
 * on, so the dialog can show its working. `cols` are the table's nutrient
 * columns ({ i, label }).
 */
export function foodRebaseFactor(item, next, nextValues, cols) {
  const unitKey = (u) => String(u || "").trim().toLowerCase();
  const oldSize = parseServingSize(item.size);
  const newSize = parseServingSize(next["Serving Size"]);
  const sameUnit = unitKey(item.unit) === unitKey(next["Serving Unit"]);
  if (sameUnit) {
    // A size servingSizeOf can't read ("", "40g") can't be scaled by on either
    // side of the edit — an entry against it counts plain servings, and it
    // still does afterwards. Only two real sizes can move apart.
    if (oldSize === null || newSize === null || oldSize === newSize) return null;
    return { factor: oldSize / newSize, exact: true };
  }
  // Calories first — it's the figure the tables lead with, so a factor drawn
  // from it is the one that's checkable by eye. Any nutrient present on both
  // sides works as well; the first is only a preference.
  const ordered = [...cols].sort((a, b) => Number(b.label.toLowerCase() === "calories") - Number(a.label.toLowerCase() === "calories"));
  for (const c of ordered) {
    const before = Number(item.values[c.i]) || 0;
    const after = Number(nextValues[c.i]) || 0;
    if (before > 0 && after > 0) return { factor: before / after, exact: false, ruler: c.label };
  }
  return { factor: null };
}

/** Remap header-keyed totals onto the food table's index-keyed columns. */
export function compareValues(cols, totals) {
  if (!totals) return null;
  const out = {};
  for (const c of cols) out[c.key] = totals[c.raw] || 0;
  return out;
}

/** The saved group or log a compare id ("group:<id>" / "log:<id>") points at, or null. */
export function findCompareRecord(compareId, { logs, groups }) {
  const [kind, ...rest] = String(compareId).split(":");
  const id = rest.join(":");
  if (!id) return null;
  const list = kind === "log" ? logs : groups;
  return (list || []).find((r) => r.id === id) || null;
}
