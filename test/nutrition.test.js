import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Importing must not capture ONEDRIVE_PATH: it's unset here, at import, and only
// pointed at a temp dir afterwards.
delete process.env.ONEDRIVE_PATH;
const resourcesBefore = process.getActiveResourcesInfo();
const nutrition = await import("../src/nutrition.js");
const resourcesAfter = process.getActiveResourcesInfo();

let root;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "dash-nutrition-"));
  await mkdir(join(root, "dashbook", "nutrition"), { recursive: true });
  process.env.ONEDRIVE_PATH = root;
});

after(async () => {
  delete process.env.ONEDRIVE_PATH;
  await rm(root, { recursive: true, force: true });
});

test("importing starts no timers or handles", () => {
  assert.deepEqual(resourcesAfter, resourcesBefore);
});

test("file paths follow ONEDRIVE_PATH at call time, not at import", () => {
  assert.equal(nutrition.nutritionFile(), `${root}/dashbook/nutrition/raw.csv`);
  assert.equal(nutrition.groupsFile(), `${root}/dashbook/nutrition/groups.json`);
  assert.equal(nutrition.foodLogsFile(), `${root}/dashbook/nutrition/food-logs.json`);
  assert.equal(nutrition.legacyMenusFile(), `${root}/dashbook/nutrition/menus.json`);
});

test("readTargetsConfig falls back to the default names with no pointer file", async () => {
  assert.deepEqual(await nutrition.readTargetsConfig(), {
    item: nutrition.TARGETS_ITEM,
    min: nutrition.TARGETS_MIN_ITEM,
    max: nutrition.TARGETS_MAX_ITEM,
  });
});

test("writeTargetsItem moves one pointer and keeps the others", async () => {
  await nutrition.writeTargetsItem("  Cut Target  ", "item");
  const saved = JSON.parse(await readFile(join(root, "dashbook", "nutrition", "targets.json"), "utf-8"));
  assert.equal(saved.item, "Cut Target");
  assert.equal(saved.min, nutrition.TARGETS_MIN_ITEM);
  assert.equal(await nutrition.readTargetsItem(), "Cut Target");
  await assert.rejects(nutrition.writeTargetsItem("x", "bogus"), /Unknown targets role/);
});

test("readNutritionTable reads the header and item names", async () => {
  await writeFile(
    nutrition.nutritionFile(),
    "Item,Serving Size,Serving Unit,Servings,Calories\r\nApple,1,each,1,95\r\n\r\nOats,40,g,1,150\r\n",
    "utf-8",
  );
  const { header, items } = await nutrition.readNutritionTable();
  assert.deepEqual(header, ["Item", "Serving Size", "Serving Unit", "Servings", "Calories"]);
  assert.deepEqual(items, ["Apple", "Oats"]);
});

test("normalizeItemName drops parentheticals, quotes and commas", () => {
  assert.equal(nutrition.normalizeItemName(`Greek "Yogurt" (plain), nonfat`), "Greek Yogurt nonfat");
  assert.equal(nutrition.normalizeItemName("  Bob's   Oats "), "Bobs Oats");
  assert.equal(nutrition.normalizeItemName(null), "");
});

test("normalizeUnit keeps only the leading unit word", () => {
  assert.equal(nutrition.normalizeUnit("oz raw"), "oz");
  assert.equal(nutrition.normalizeUnit("Cup (chopped)"), "cup");
  assert.equal(nutrition.normalizeUnit("fl oz"), "fl oz");
  assert.equal(nutrition.normalizeUnit(""), "");
  assert.equal(nutrition.normalizeUnit(undefined), "");
});

test("buildFoodRecord fills every column in the header's order", () => {
  const header = ["Item", "Serving Size", "Serving Unit", "Servings", "Calories", "Protein"];
  const record = nutrition.buildFoodRecord(header, {
    item: "Chicken (grilled)",
    "serving size": "4",
    "Serving Unit": "oz cooked",
    Servings: 3,
    calories: 187.456,
  });
  assert.deepEqual(record, {
    Item: "Chicken",
    "Serving Size": "4",
    "Serving Unit": "oz",
    Servings: "1",
    Calories: "187",
    Protein: "0",
  });
  assert.deepEqual(Object.keys(record), header);
});

test("buildFoodRecord defaults serving size to 1 and keeps blanks only when allowed", () => {
  const header = ["Item", "Serving Size", "Calories"];
  assert.deepEqual(nutrition.buildFoodRecord(header, { name: "Day", Calories: "" }), {
    Item: "Day", "Serving Size": "1", Calories: "0",
  });
  assert.deepEqual(nutrition.buildFoodRecord(header, { name: "Day", Calories: "" }, { allowBlank: true }), {
    Item: "Day", "Serving Size": "1", Calories: "",
  });
  assert.throws(() => nutrition.buildFoodRecord(header, { Calories: 5 }), /missing an item name/);
});
