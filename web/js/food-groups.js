// ── Groups tab ────────────────────────────────────────
// Saved groups (meals): the Groups tab's cards and table, the group builder,
// the combobox the builders search with, and the food-row pieces (stepper,
// name, drag grip) the Meal Log tab shares. Moved out of app.js; the Meal Log
// tab (meal-log.js) and this module import from each other, but only call
// across at run time, never while the modules are first evaluated.
import { currentTab } from "./current-tab.js";
import { escapeHtml } from "./format.js";
import { invalidateLogs, loadLogs } from "./meal-log.js";
import {
  NUTRITION_GROUP_ORDER, fmtNutrient, isDatalistPick, nutritionGroupOf, scaledFoodValues, servingSizeOf,
  splitMetricLabel, steppedQty, typedQty,
} from "./nutrient-format.js";
import {
  createViewToggle, disclosureName, editRowActions, iconAction, nameEditor, renderNutrientTable,
  renderTableKeepingScroll, rowActions, setBtnBusy, syncExpandAllBtn, syncPinnedTableRows, tableColsFromNames,
  toggleExpandAll,
} from "./nutrient-table.js";

// ── Groups ─────────────────────────────────────────────
// A group is a named list of foods from the nutrition CSV, each with a quantity.
// Only name + qty are persisted (in nutrition/groups.json); the server recomputes
// totals from the CSV, so fixing a food's data fixes every group that uses it.
export let groupsLoaded = false;
export let groupsData = { groups: [], foods: [], nutrientCols: [] };
let groupDraft = null; // { id, name, items: [{ item, qty }] }
const groupsExpanded = new Set();

export const groupsContentEl = document.getElementById("groups-content");
const groupsCountEl = document.getElementById("groups-count");
const groupNewBtn = document.getElementById("group-new-btn");
const groupBuilderEl = document.getElementById("group-builder");
const groupNameEl = document.getElementById("group-name");
const groupFoodSearchEl = document.getElementById("group-food-search");
const groupFoodResultsEl = document.getElementById("group-food-results");
const groupItemsEl = document.getElementById("group-items");
const groupTotalsEl = document.getElementById("group-totals");
const groupSaveBtn = document.getElementById("group-save-btn");
const groupCancelBtn = document.getElementById("group-cancel-btn");
const groupStatusEl = document.getElementById("group-status");

/**
 * Autocomplete dropdown for the group/log builders.
 *
 * Opens on focus with the full list (not just after typing), filters as you
 * type, and supports ↑/↓ to move, Enter to pick, Escape to dismiss. Selection
 * is keyed by a stable value so callers never parse rendered markup.
 *
 * @param {object} opts
 * @param {HTMLInputElement} opts.input
 * @param {HTMLElement}      opts.list       Container for the options.
 * @param {Function}         opts.getItems   (query) => item[]
 * @param {Function}         opts.valueOf    (item) => string  — passed back on select.
 * @param {Function}         opts.renderItem (item) => inner HTML for one option.
 * @param {Function}         opts.onSelect   (value) => void
 * @param {string}           [opts.emptyText]
 */
export function createCombobox({ input, list, getItems, valueOf, renderItem, onSelect, emptyText = "No matches." }) {
  if (!input || !list) return { close() {}, refresh() {} };
  let items = [];
  let active = -1;
  let open = false;

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-autocomplete", "list");
  list.setAttribute("role", "listbox");

  function paint() {
    list.innerHTML = items.length
      ? items
          .map(
            (it, i) =>
              `<button class="group-food-result${i === active ? " is-active" : ""}" role="option" aria-selected="${i === active}" data-value="${escapeHtml(valueOf(it))}" type="button">${renderItem(it)}</button>`
          )
          .join("")
      : `<div class="group-empty-hint">${escapeHtml(emptyText)}</div>`;
    if (active >= 0) list.children[active]?.scrollIntoView({ block: "nearest" });
  }

  function show(query) {
    items = getItems(query) || [];
    active = -1;
    open = true;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    paint();
  }

  function close() {
    open = false;
    active = -1;
    list.hidden = true;
    list.innerHTML = "";
    input.setAttribute("aria-expanded", "false");
  }

  function move(delta) {
    if (!open) { show(input.value); return; }
    if (items.length === 0) return;
    active = (active + delta + items.length) % items.length;
    paint();
  }

  function choose(i) {
    const it = items[i];
    if (!it) return;
    onSelect(valueOf(it));
  }

  input.addEventListener("focus", () => show(input.value));
  input.addEventListener("input", () => show(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Enter") {
      if (!open || items.length === 0) return;
      e.preventDefault();
      choose(active >= 0 ? active : 0);
    } else if (e.key === "Escape") { close(); }
  });

  // mousedown fires before blur, so pick here rather than on click — otherwise
  // the blur handler closes the list out from under the click.
  list.addEventListener("mousedown", (e) => {
    const btn = e.target.closest(".group-food-result");
    if (!btn) return;
    e.preventDefault();
    onSelect(btn.dataset.value);
  });
  list.addEventListener("mousemove", (e) => {
    const btn = e.target.closest(".group-food-result");
    if (!btn) return;
    const i = [...list.children].indexOf(btn);
    if (i !== active) { active = i; paint(); }
  });

  input.addEventListener("blur", () => { setTimeout(close, 0); });

  close(); // don't rely on the markup shipping with `hidden`
  return { close, refresh: () => { if (open) show(input.value); } };
}

/**
 * Nutrition data cascades: foods → groups → logs, with totals recomputed at
 * every level. Editing something upstream therefore stales everything below
 * it, so each tab drops its cache and refetches the next time you land on it
 * (setTab's `!xLoaded` guards) — or right now, if you're already looking at it.
 */
export function invalidateNutritionBelow(level) {
  if (level === "foods") groupsLoaded = false;
  // Also lets the Food tab's compare row, which draws on the same data, refetch.
  invalidateLogs();
  // Refresh whichever tab is on screen right now; the rest reload on arrival.
  if (currentTab === "groups" && !groupsLoaded) loadGroups();
  if (currentTab === "food-logs") loadLogs();
}

/** Drop the groups cache so the Groups tab refetches the next time it loads. */
export function invalidateGroups() {
  groupsLoaded = false;
}

export const GROUP_SUMMARY_COLS = [
  ["Calories", ""], ["Carbs (g)", "g"], ["Protein (g)", "g"], ["Fat (g)", "g"],
  ["Fiber (g)", "g"], ["Sodium (mg)", "mg"],
];

function groupFoodByName(name) {
  return groupsData.foods.find((f) => f.name.toLowerCase() === String(name).toLowerCase());
}

/** Live totals for the draft, computed client-side so the builder updates instantly. */
function draftTotals() {
  const totals = {};
  for (const c of groupsData.nutrientCols) totals[c] = 0;
  for (const it of groupDraft?.items || []) {
    const food = groupFoodByName(it.item);
    if (!food) continue;
    for (const c of groupsData.nutrientCols) totals[c] += (food.values[c] || 0) * (it.qty || 1);
  }
  return totals;
}

export function renderGroupMacroBar(totals) {
  const energy = {
    carbs: (totals["Carbs (g)"] || 0) * 4,
    protein: (totals["Protein (g)"] || 0) * 4,
    fat: (totals["Fat (g)"] || 0) * 9,
  };
  const sum = energy.carbs + energy.protein + energy.fat;
  if (sum <= 0) return `<div class="nutrition-bar nutrition-bar-empty"></div>`;
  const segs = ["carbs", "protein", "fat"]
    .filter((k) => energy[k] > 0)
    .map((k) => {
      const pct = (energy[k] / sum) * 100;
      const label = k[0].toUpperCase() + k.slice(1);
      const tip = `${label}: ${Math.round(energy[k])} cal · ${Math.round(pct)}%`;
      return `<div class="nutrition-seg" data-macro="${k}" style="flex:${pct.toFixed(3)}" title="${escapeHtml(tip)}"></div>`;
    })
    .join("");
  return `<div class="nutrition-bar">${segs}</div>`;
}

// ── Daily targets ──
// The targets are a row in raw.csv (see TARGETS_ITEM in src/nutrition.js), so
// editing them in Excel is all it takes to change what the Log tab compares
// against. Most are floors — hit them or you're short. These few are ceilings,
// where coming in under is the win, so they get scored the other way around.
const NUTRIENT_LIMITS = new Set([
  "Sodium (mg)", "Sugar (g)", "Added Sugar (g)", "Fructose (g)", "Saturated Fat (g)",
  "Trans Fat (g)", "Cholesterol (mg)", "Caffeine (mg)",
]);

// How near a target still counts as hitting it. A day is planned from serving
// sizes, not weighed out, so neither edge is a hard line — 2415mg of sodium
// against 2300 isn't a day worth marking, and neither is 81% of the iodine.
//
// The two aren't the same distance out on purpose. A floor is a figure to get
// near, and most of these are micronutrients where the target is itself a round
// guess; a ceiling is a line not to cross, so it's held closer.
const TARGET_UNDER_OK = 75;  // floors: this share of the target is enough
const TARGET_OVER_OK = 110;  // ceilings: this far past it is still fine

/**
 * Score one nutrient against its target. Returns null when there's no usable
 * target (a 0 in the targets row means "not tracked", not "must be zero").
 */
function targetProgress(col, value, target) {
  if (!Number.isFinite(target) || target <= 0) return null;
  const pct = (value / target) * 100;
  const isLimit = NUTRIENT_LIMITS.has(col);
  const state = isLimit
    ? (pct <= TARGET_OVER_OK ? "met" : "over")
    : pct < TARGET_UNDER_OK ? "under" : "met";
  return { pct, state, isLimit, target };
}

/**
 * Grouped grid of every nutrient in a totals object — shared by groups and
 * logs. When `targets` is passed (logs), each cell also shows its share of
 * the daily target.
 */
export function renderTotalsDetail(totals, nutrientCols, targets = null) {
  const groups = new Map();
  for (const col of nutrientCols) {
    const { label, units } = splitMetricLabel(col);
    const g = nutritionGroupOf(label);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ col, label, units });
  }
  const blocks = NUTRITION_GROUP_ORDER.filter((g) => groups.has(g)).map((g) => {
    const cells = groups
      .get(g)
      .map(({ col, label, units }) => {
        const v = totals[col] || 0;
        const p = targets ? targetProgress(col, v, targets.values[col]) : null;
        const goal = p
          ? `<span class="nutrition-cell-goal" data-state="${p.state}">
               <span class="nutrition-cell-bar"><span style="width:${Math.min(100, Math.max(0, p.pct)).toFixed(1)}%"></span></span>
               <span class="nutrition-cell-pct">${Math.round(p.pct)}% of ${fmtNutrient(p.target)}</span>
             </span>`
          : "";
        return `<div class="nutrition-cell${v === 0 ? " is-zero" : ""}">
          <span class="nutrition-cell-label" title="${escapeHtml(col)}">${escapeHtml(label)}</span>
          <span class="nutrition-cell-value">${fmtNutrient(v)}${units ? `<span class="nutrition-cell-units">${escapeHtml(units)}</span>` : ""}</span>
          ${goal}
        </div>`;
      })
      .join("");
    return `<div class="nutrition-group"><h4 class="nutrition-group-title">${escapeHtml(g)}</h4><div class="nutrition-grid">${cells}</div></div>`;
  });
  return `<div class="nutrition-detail">${blocks.join("")}</div>`;
}

export function renderGroupSummaryStats(totals) {
  return GROUP_SUMMARY_COLS.map(([col, units]) => {
    const label = col.replace(/\s*\([^)]*\)$/, "");
    return `<span class="nutrition-stat"><span class="nutrition-stat-label">${escapeHtml(label)}</span>${fmtNutrient(totals[col] || 0)}<span class="nutrition-stat-units">${units}</span></span>`;
  }).join("");
}

// ── Builder ──
function renderGroupDraft() {
  if (!groupDraft) return;
  groupItemsEl.innerHTML = groupDraft.items.length
    ? groupDraft.items
        .map((it, i) => {
          const food = groupFoodByName(it.item);
          const cal = food ? fmtNutrient((food.values["Calories"] || 0) * it.qty) : "—";
          // The stepper works in the food's own unit — 100 g of banana, not one
          // serving of it — so the serving size has no line of its own to sit
          // on any more; the unit rides beside the box that sets it. Only a
          // food the table has lost still says something under its name.
          const size = servingSizeOf(food);
          const unit = food ? (size ? food.servingUnit : "servings") : "";
          const amount = size ? fmtNutrient(size * it.qty) : it.qty;
          return `
            <div class="group-item${food ? "" : " missing"}" data-i="${i}">
              <span class="group-item-name">${escapeHtml(it.item)}${
                food ? "" : `<span class="group-item-serving">not in table</span>`
              }</span>
              <span class="group-item-qty">
                <button class="group-qty-btn" data-act="dec" data-i="${i}" type="button" aria-label="Less">−</button>
                <input class="group-qty-input" data-i="${i}" type="number" min="0" step="${size ? "any" : "0.25"}"
                       value="${amount}" aria-label="${
                         size ? `Amount of ${escapeHtml(it.item)} in ${escapeHtml(unit)}` : `Servings of ${escapeHtml(it.item)}`
                       }" />
                <button class="group-qty-btn" data-act="inc" data-i="${i}" type="button" aria-label="More">+</button>
                <span class="group-item-unit">${escapeHtml(unit)}</span>
              </span>
              <span class="group-item-cal">${cal}<span class="nutrition-cal-units">cal</span></span>
              <button class="group-item-remove" data-act="remove" data-i="${i}" type="button" aria-label="Remove">×</button>
            </div>`;
        })
        .join("")
    : `<div class="group-empty-hint">Search above to add foods.</div>`;

  const totals = draftTotals();
  groupTotalsEl.hidden = groupDraft.items.length === 0;
  groupTotalsEl.innerHTML = `
    <div class="group-totals-head">
      <span class="group-totals-label">Total</span>
      <span class="group-totals-cal">${fmtNutrient(totals["Calories"] || 0)}<span class="nutrition-cal-units">cal</span></span>
    </div>
    ${renderGroupMacroBar(totals)}
    <div class="nutrition-stats">${renderGroupSummaryStats(totals)}</div>`;
}

const groupFoodCombo = createCombobox({
  input: groupFoodSearchEl,
  list: groupFoodResultsEl,
  getItems: (q) => {
    const query = q.trim().toLowerCase();
    const all = groupsData.foods;
    return (query ? all.filter((f) => f.name.toLowerCase().includes(query)) : all).slice(0, 50);
  },
  valueOf: (f) => f.name,
  renderItem: (f) =>
    `<span>${escapeHtml(f.name)}</span>` +
    `<span class="group-food-meta">${escapeHtml(`${f.servingSize} ${f.servingUnit}`.trim())} · ${fmtNutrient(f.values["Calories"] || 0)} cal</span>`,
  onSelect: (name) => addFoodToDraft(name),
  emptyText: "No foods match.",
});

function addFoodToDraft(name) {
  // Its own line every time — a food already in the group can be listed again
  // rather than folded into the row that's there. Rows are addressed by
  // position, so a repeated name costs nothing.
  groupDraft.items.push({ item: name, qty: 1 });
  groupFoodSearchEl.value = "";
  groupFoodCombo.close();
  renderGroupDraft();
}

function openGroupBuilder(group) {
  groupDraft = group
    ? { id: group.id, name: group.name, items: (group.items || []).map((it) => ({ item: it.item, qty: it.qty })) }
    : { id: null, name: "", items: [] };
  groupNameEl.value = groupDraft.name;
  groupFoodSearchEl.value = "";
  groupStatusEl.textContent = "";
  groupFoodCombo.close();
  renderGroupDraft();
  groupBuilderEl.hidden = false;
  groupNewBtn.classList.add("open");
  groupNameEl.focus();
}

/** Empty every field in the builder — hiding it alone leaves stale markup behind. */
function clearGroupBuilder() {
  groupNameEl.value = "";
  groupFoodSearchEl.value = "";
  groupFoodResultsEl.innerHTML = "";
  groupFoodResultsEl.hidden = true;
  groupItemsEl.innerHTML = "";
  groupTotalsEl.innerHTML = "";
  groupTotalsEl.hidden = true;
  groupStatusEl.textContent = "";
}

function closeGroupBuilder() {
  groupDraft = null;
  clearGroupBuilder();
  groupBuilderEl.hidden = true;
  groupNewBtn.classList.remove("open");
}

groupNewBtn?.addEventListener("click", () => {
  if (groupBuilderEl.hidden) openGroupBuilder(null);
  else closeGroupBuilder();
});
groupCancelBtn?.addEventListener("click", closeGroupBuilder);
groupNameEl?.addEventListener("input", () => { if (groupDraft) groupDraft.name = groupNameEl.value; });
groupItemsEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn || !groupDraft) return;
  const i = Number(btn.dataset.i);
  const item = groupDraft.items[i];
  if (!item) return;
  if (btn.dataset.act === "remove") groupDraft.items.splice(i, 1);
  // Same steps as the tables: the food's own unit, in tidy increments of it.
  else if (btn.dataset.act === "inc") item.qty = steppedQty(groupFoodByName(item.item), item.qty, 1);
  else if (btn.dataset.act === "dec") item.qty = steppedQty(groupFoodByName(item.item), item.qty, -1);
  renderGroupDraft();
});

groupItemsEl?.addEventListener("change", (e) => {
  const input = e.target.closest(".group-qty-input");
  if (!input || !groupDraft) return;
  const item = groupDraft.items[Number(input.dataset.i)];
  if (!item) return;
  item.qty = typedQty(groupFoodByName(item.item), input.value);
  renderGroupDraft();
});

groupSaveBtn?.addEventListener("click", async () => {
  if (!groupDraft) return;
  if (!groupDraft.name.trim()) { groupStatusEl.textContent = "Give the group a name."; return; }
  if (groupDraft.items.length === 0) { groupStatusEl.textContent = "Add at least one food."; return; }
  groupSaveBtn.disabled = true;
  groupStatusEl.textContent = "Saving…";
  try {
    const res = await fetch("/api/groups/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(groupDraft),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    closeGroupBuilder();
    groupsLoaded = false;
    await loadGroups();
    // Logs embed this group's name and totals — restale them.
    invalidateNutritionBelow("groups");
  } catch (err) {
    groupStatusEl.textContent = err.message;
  } finally {
    groupSaveBtn.disabled = false;
  }
});

// ── Saved groups ──
/**
 * "Blueberries ×25, Egg Whites ×3" — a group's foods on one line. Quantities are
 * servings, which a gram-scaled food leaves at things like 0.6522; two decimals
 * is as much as the line can carry legibly.
 */
export function foodListSummary(foods) {
  return (foods || [])
    .map((f) => `${f.item}${f.qty !== 1 ? ` ×${Math.round(f.qty * 100) / 100}` : ""}`)
    .join(", ");
}

function renderGroupCard(group) {
  const open = groupsExpanded.has(group.id);
  const foods = foodListSummary(group.resolved);
  const detail = open ? renderTotalsDetail(group.totals, groupsData.nutrientCols) : "";

  return `
    <div class="group-card${open ? " open" : ""}" data-id="${escapeHtml(group.id)}">
      <button class="group-card-head" type="button" aria-expanded="${open}">
        <span class="group-card-main">
          <span class="group-card-name">${escapeHtml(group.name)}</span>
          <span class="group-card-foods">${escapeHtml(foods) || "no foods"}</span>
        </span>
        <span class="nutrition-cal">${fmtNutrient(group.totals["Calories"] || 0)}<span class="nutrition-cal-units">cal</span></span>
      </button>
      <div class="nutrition-row-viz">
        ${renderGroupMacroBar(group.totals)}
        <div class="nutrition-stats">${renderGroupSummaryStats(group.totals)}</div>
      </div>
      ${group.missing.length ? `<div class="group-missing">Not in the food table: ${escapeHtml(group.missing.join(", "))}</div>` : ""}
      ${detail}
      <div class="group-card-actions">
        <button class="group-edit-btn" data-act="edit" data-id="${escapeHtml(group.id)}" type="button">Edit</button>
        <button class="group-delete-btn" data-act="delete" data-id="${escapeHtml(group.id)}" type="button">Delete</button>
      </div>
    </div>`;
}

function renderGroups() {
  groupsCountEl.textContent = String(groupsData.groups.length);
  // Ahead of the empty-list return, so the button hides when there's nothing.
  syncExpandAllBtn(groupsExpandAllBtn, groupsData.groups, groupsExpanded);
  // A repeated item name in raw.csv can't be told apart by name alone, so the
  // first row wins and the rest are flagged here.
  const dupes = groupsData.duplicateFoods || [];
  const warning = dupes.length
    ? `<div class="group-missing group-dupe-warning">Duplicate food ${dupes.length === 1 ? "name" : "names"} in raw.csv — groups use the first row of ${escapeHtml(dupes.join(", "))}.</div>`
    : "";
  if (groupsData.groups.length === 0) {
    groupsContentEl.innerHTML = warning + `<div class="empty">No groups yet. Use “New group” to build one from your foods.</div>`;
    return;
  }
  const sorted = [...groupsData.groups].sort((a, b) => a.name.localeCompare(b.name));
  if (!groupsView.isTable()) {
    groupsContentEl.innerHTML = warning + sorted.map(renderGroupCard).join("");
    return;
  }

  // Table mode nests: a totals row per group, then — once expanded — one row per
  // food showing its contribution at that quantity, then a picker row for
  // adding another. Edits are staged in `groupEdits` and only hit the server on
  // Save, so the rows here render from the pending list whenever one exists.
  const cols = tableColsFromNames(groupsData.nutrientCols);
  const rows = [];
  for (const m of sorted) {
    const pending = groupEdits.get(m.id);
    const items = pending || m.items || [];
    // Unsaved edits force the group open — its foods are the whole point of the
    // edit, and collapsing them would strand it out of sight.
    const open = groupsExpanded.has(m.id) || Boolean(pending);
    // Renaming and editing the foods are the same edit as far as saving goes:
    // either one turns the row's Edit/Delete into Save/Cancel, and one write
    // commits both.
    const renaming = groupNameEdits.has(m.id);
    rows.push({
      nameHtml: renaming
        ? nameEditor({
            name: groupNameEdits.get(m.id),
            data: `data-id="${escapeHtml(m.id)}"`,
            aria: "Group name",
            caret: { act: "toggle-rows", data: `data-id="${escapeHtml(m.id)}"`, open },
          })
        : disclosureName(m.id, m.name, open),
      meta: `${items.length} food${items.length === 1 ? "" : "s"}${pending ? " · unsaved" : ""}`,
      values: pending ? itemsTotals(cols, items) : m.totals,
      actions: pending || renaming ? editRowActions(m.id) : rowActions(m.id),
      // Dropping a food onto the group row itself puts it at the top of that
      // group — where the line lands — and works while the group is collapsed.
      attrs: foodDropAttrs("group", m.id, "start"),
      variant: "parent",
    });
    if (!open) continue;
    items.forEach((it, i) => {
      const food = groupFoodByName(it.item);
      rows.push({
        nameHtml: foodRowName(it.item, food, { draggable: true }),
        // The stepper edits the serving amount, so it lives in that column.
        lead: { unit: foodLead(food, it.qty).unit },
        leadHtml: { size: groupChildControls(m.id, it, i) },
        values: scaledFoodValues(cols, food, it.qty),
        // By position, not by name: a group can list the same food twice.
        actions: removeRowAction(
          "remove-food",
          `data-id="${escapeHtml(m.id)}" data-i="${i}"`,
          it.item,
        ),
        attrs: foodDragAttrs("group", m.id, it.item, i),
        variant: "child",
      });
    });
    rows.push({
      nameHtml: groupAddFoodInput(m.id),
      values: null,
      actions: "",
      attrs: foodDropAttrs("group", m.id, "end"),
      variant: "add",
    });
  }
  // Same yardstick as the Food and Meal Log tabs: the daily targets ride in
  // the header so every nutrient can be read against them while the body
  // scrolls. A group is a fraction of a day, so this is a ceiling, not a goal.
  const pinned = groupsData.targets
    ? { name: groupsData.targets.name, values: groupsData.targets.values, variant: "target" }
    : null;
  groupsContentEl.innerHTML =
    warning + groupFoodDatalist() + renderNutrientTable(cols, rows, { pinned, stickyParents: true });
  syncPinnedTableRows(groupsContentEl);
}

/**
 * Group totals recomputed locally, so staged edits show before they're saved.
 * The Meal Log tab passes its own food lookup — it holds a separate copy of
 * the table, loaded with the logs rather than the groups.
 */
export function itemsTotals(cols, items, foodByName = groupFoodByName) {
  const totals = {};
  for (const c of cols) totals[c.key] = 0;
  for (const it of items) {
    const food = foodByName(it.item);
    if (!food) continue;
    for (const c of cols) totals[c.key] += (food.values[c.key] || 0) * it.qty;
  }
  return totals;
}

// Staged, unsaved item lists by group id. Absent = the group is clean.
export const groupEdits = new Map();
// Staged names, by group id — present only while a row is being renamed, which
// is also what puts its name in a box. Saved by the same Save as the foods.
const groupNameEdits = new Map();

/** Stage a change against a group's pending list and repaint. */
export function editGroupItems(groupId, fn) {
  const group = groupsData.groups.find((m) => m.id === groupId);
  if (!group) return;
  const items = (groupEdits.get(groupId) || group.items || []).map((it) => ({ ...it }));
  groupEdits.set(groupId, fn(items) || items);
  renderGroupsKeepingScroll();
}

// A re-render rebuilds the table, which would otherwise snap back to the first
// column and the top of the list mid-edit.
function renderGroupsKeepingScroll() {
  renderTableKeepingScroll(groupsContentEl, renderGroups);
}


/**
 * The food name plus its quantity stepper. The stepper lives in the name cell
 * because it edits what the row *is*; removing the row is an action, so it goes
 * in the pinned actions column with Edit/Delete — see removeRowAction.
 *
 * Shared with the Meal Log tab's third level, which edits the same foods from
 * one level further down: `data` is how that tab addresses the row and `acts`
 * are the action names its own handler listens for.
 */
export function foodRowControls(r, food, data, acts) {
  const size = servingSizeOf(food);
  const unit = food?.servingUnit || "";
  const btn = (act, label, aria) =>
    `<button class="ntable-qty-btn" data-act="${act}" ${data} type="button" aria-label="${aria}">${label}</button>`;
  // The amount is what you'd actually measure out, so that's all the row says —
  // the serving count it converts to is bookkeeping, not something to read. The
  // unit it's in has its own column now, so it isn't repeated here.
  const amount = size ? `${fmtNutrient(size * r.qty)}` : String(r.qty);
  return `<span class="ntable-child-controls">
      ${btn(acts.dec, "−", "Less")}
      <input class="ntable-qty-input" type="number" min="0" step="${size ? "any" : "0.25"}" value="${amount}"
             ${data} aria-label="${size ? `Amount of ${escapeHtml(r.item)} in ${escapeHtml(unit)}` : `Servings of ${escapeHtml(r.item)}`}" />
      ${btn(acts.inc, "+", "More")}
    </span>`;
}

// Six dots — the usual grip. Filled circles rather than strokes, so it reads as
// texture to take hold of instead of one more line icon in a column of them.
export const DRAG_GRIP_ICON = `<svg viewBox="0 0 24 24" width="11" height="14" aria-hidden="true">${
  [8, 16].map((x) => [6, 12, 18].map((y) => `<circle cx="${x}" cy="${y}" r="1.7" fill="currentColor"></circle>`).join("")).join("")
}</svg>`;

/**
 * A food row's name cell — the name, and a note when it isn't in raw.csv.
 *
 * `draggable` prefixes the grip that reorders the row, and `before` anything
 * that belongs ahead of it. Both hang back into the row's indent, so the food
 * names still line up under each other and under the picker below them.
 */
export function foodRowName(item, food, { draggable = false, before = "" } = {}) {
  const text = `<span class="ntable-name-text">${escapeHtml(item)}</span>` +
    (food ? "" : `<span class="ntable-child-serving">not in the food table</span>`);
  if (!draggable) return text;
  return `<span class="ntable-drag-name">${before}<span class="ntable-drag-handle"
      title="Drag to reorder — or onto another meal to move it there"
      aria-hidden="true">${DRAG_GRIP_ICON}</span><span class="ntable-drag-name-main">${text}</span></span>`;
}

/**
 * What a food row is, for dragging: something to pick up, and somewhere another
 * food can land. `scope` says which tab's model owns it — see the food-drag
 * section for the two.
 *
 * `index` is the row's place in the list its owner holds, and it's how the row
 * is addressed: the same food can be listed twice in one group, as two helpings
 * of it, and by name a drag on either would find the first. The name rides
 * along only for what a drag shows and for looking the food itself up.
 */
export function foodDragAttrs(scope, owner, item, index) {
  const o = escapeHtml(owner);
  const i = escapeHtml(item);
  return `data-drag-scope="${scope}" data-drag-owner="${o}" data-drag-item="${i}" ` +
    `data-drop-scope="${scope}" data-drop-owner="${o}" data-drop-item="${i}" ` +
    `data-drag-index="${index}" data-drop-index="${index}"`;
}

/**
 * A row that holds no food of its own but still accepts one: a group's own row
 * (`start` — the top of its list) or its add row (`end`).
 */
export function foodDropAttrs(scope, owner, pos) {
  return `data-drop-scope="${scope}" data-drop-owner="${escapeHtml(owner)}" data-drop-pos="${pos}"`;
}

/**
 * The Serving/Unit columns for a food row: the amount this row contributes, in
 * the food's own unit. A food whose serving size isn't a number ("1/2") can't
 * be scaled, so the row falls back to a count of servings.
 */
export function foodLead(food, qty) {
  if (!food) return { size: "", unit: "" };
  const size = servingSizeOf(food);
  if (!size) return { size: `×${Math.round(qty * 100) / 100}`, unit: food.servingUnit || "servings" };
  return { size: fmtNutrient(size * qty), unit: food.servingUnit || "" };
}

/**
 * A nested row's Remove, for the actions column every row of a table shares.
 * Same trash icon as Delete — the two differ in what they act on, not in what
 * they look like, and the row you're on already says which. `data` addresses
 * the row.
 */
export function removeRowAction(act, data, label) {
  return iconAction(act, "delete", `Remove ${label}`, data, "ntable-icon-danger");
}

function groupChildControls(groupId, r, i) {
  return foodRowControls(
    r,
    groupFoodByName(r.item),
    `data-id="${escapeHtml(groupId)}" data-i="${i}" data-item="${escapeHtml(r.item)}"`,
    { dec: "qty-dec", inc: "qty-inc" },
  );
}

/**
 * Type-to-search over ~90 foods. A `datalist` rather than a custom dropdown
 * because the browser draws that popup as native chrome — an absolutely
 * positioned list would be clipped by the table wrapper's own overflow.
 */
function groupAddFoodInput(groupId) {
  return `<input class="ntable-add-input" list="${GROUP_FOOD_LIST_ID}" type="text"
      data-group="${escapeHtml(groupId)}" placeholder="+ Add food…"
      autocomplete="off" aria-label="Add a food to this group" />`;
}

const GROUP_FOOD_LIST_ID = "group-food-options";


/** One shared option list for every add row on the tab. */
function groupFoodDatalist() {
  const foods = [...(groupsData.foods || [])].sort((a, b) => a.name.localeCompare(b.name));
  return `<datalist id="${GROUP_FOOD_LIST_ID}">${foods
    .map((f) => `<option value="${escapeHtml(f.name)}"></option>`)
    .join("")}</datalist>`;
}

/**
 * Persist a group's item list, then refresh groups and anything downstream.
 * `name` is the renamed one when the row was being renamed as well — the two
 * edits share a Save, and the group is written whole either way.
 */
export async function saveGroupItems(group, items, name = group.name) {
  await postGroupItems(group, items, name);
  groupsLoaded = false;
  await loadGroups();
  invalidateNutritionBelow("groups");
}

/**
 * The write on its own, without the reload. The Meal Log tab's Save can commit
 * several groups and then the day itself, and reloading between each would
 * refetch — and repaint — once per group on the way through.
 */
export async function postGroupItems(group, items, name = group.name) {
  const res = await fetch("/api/groups/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: group.id, name, notes: group.notes || "", items }),
  });
  if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
}

/**
 * One of the add rows, committed. Rows are addressed by position, so a food
 * already in the group is added again as a line of its own rather than folded
 * into the one that's there.
 */
function commitGroupAddInput(add) {
  if (!add.value.trim()) return;
  // Only commit on an exact food — a half-typed name shouldn't add anything.
  const food = groupFoodByName(add.value.trim());
  if (!food) {
    add.value = "";
    return;
  }
  add.value = "";
  editGroupItems(add.dataset.group, (items) => {
    items.push({ item: food.name, qty: 1 });
  });
}

groupsContentEl?.addEventListener("change", (e) => {
  const qtyInput = e.target.closest(".ntable-qty-input");
  if (qtyInput) {
    const qty = typedQty(groupFoodByName(qtyInput.dataset.item), qtyInput.value);
    editGroupItems(qtyInput.dataset.id, (items) => {
      const it = items[Number(qtyInput.dataset.i)];
      if (it) it.qty = qty;
    });
    return;
  }
  const add = e.target.closest(".ntable-add-input");
  if (add) commitGroupAddInput(add);
});

// A name is staged as it's typed and never repaints: the row's numbers don't
// depend on it, and a re-render would take the caret out of the box — or worse,
// replace the Save button between the blur and the click that lands on it.
groupsContentEl?.addEventListener("input", (e) => {
  const add = e.target.closest(".ntable-add-input");
  if (add) {
    if (isDatalistPick(e)) commitGroupAddInput(add);
    return;
  }
  const nameInput = e.target.closest(".ntable-name-input");
  if (nameInput) groupNameEdits.set(nameInput.dataset.id, nameInput.value);
});

// Enter commits the rename, Escape drops it — the two things the keyboard
// should do in a box that has Save and Cancel sitting beside it.
groupsContentEl?.addEventListener("keydown", (e) => {
  const nameInput = e.target.closest(".ntable-name-input");
  if (!nameInput || (e.key !== "Enter" && e.key !== "Escape")) return;
  e.preventDefault();
  const id = CSS.escape(nameInput.dataset.id);
  const act = e.key === "Enter" ? "save-edits" : "cancel-edits";
  groupsContentEl.querySelector(`[data-act="${act}"][data-id="${id}"]`)?.click();
});

const groupsView = createViewToggle(
  document.getElementById("groups-view"),
  "dash-groups-view",
  () => renderGroups(),
);

// Shared with the cards view's own disclosure, so the button reads the same
// state in either mode.
const groupsExpandAllBtn = document.getElementById("groups-expand-all");
groupsExpandAllBtn?.addEventListener("click", () =>
  toggleExpandAll(groupsData.groups, groupsExpanded, renderGroups),
);

groupsContentEl?.addEventListener("click", async (e) => {
  const actBtn = e.target.closest("[data-act]");
  if (actBtn) {
    const group = groupsData.groups.find((m) => m.id === actBtn.dataset.id);
    if (!group) return;
    const act = actBtn.dataset.act;
    if (act === "toggle-rows") {
      if (groupsExpanded.has(group.id)) groupsExpanded.delete(group.id);
      else groupsExpanded.add(group.id);
      renderGroupsKeepingScroll();
      return;
    }
    // Staged edits — nothing reaches the server until Save.
    if (act === "qty-inc" || act === "qty-dec") {
      const dir = act === "qty-inc" ? 1 : -1;
      const food = groupFoodByName(actBtn.dataset.item);
      editGroupItems(group.id, (items) => {
        const it = items[Number(actBtn.dataset.i)];
        if (it) it.qty = steppedQty(food, it.qty, dir);
      });
      return;
    }
    if (act === "remove-food") {
      // By position: the same food can be listed twice, and by name this would
      // take the first of them whichever row was clicked.
      const i = Number(actBtn.dataset.i);
      editGroupItems(group.id, (items) => items.filter((_, n) => n !== i));
      return;
    }
    if (act === "cancel-edits") {
      groupEdits.delete(group.id);
      groupNameEdits.delete(group.id);
      renderGroupsKeepingScroll();
      return;
    }
    if (act === "save-edits") {
      const items = groupEdits.get(group.id);
      const name = groupNameEdits.get(group.id);
      // The button only exists while one of the two is staged — this catches a
      // second click on a Save already in flight.
      if (!items && name === undefined) return;
      setBtnBusy(actBtn, "Saving…");
      groupEdits.delete(group.id);
      groupNameEdits.delete(group.id);
      try {
        // A name typed away to nothing isn't a rename — the server would reject
        // it, and the row has nowhere to say so, so the old name stands.
        await saveGroupItems(group, items || group.items || [], name?.trim() || group.name);
      } catch (err) {
        // Put the edits back so they aren't lost.
        if (items) groupEdits.set(group.id, items);
        if (name !== undefined) groupNameEdits.set(group.id, name);
        renderGroupsKeepingScroll();
        console.error(err);
      }
      return;
    }
    if (act === "edit") {
      // In the table the row itself is the editor: the name turns into a box and
      // the actions into Save/Cancel. The cards view has no such row, so there
      // Edit still opens the builder below the list.
      if (groupsView.isTable()) {
        groupNameEdits.set(group.id, group.name);
        renderGroupsKeepingScroll();
        groupsContentEl.querySelector(`.ntable-name-input[data-id="${CSS.escape(group.id)}"]`)?.focus();
        return;
      }
      openGroupBuilder(group);
      groupBuilderEl.scrollIntoView({ block: "nearest" });
    } else if (act === "delete") {
      setBtnBusy(actBtn, "Deleting…");
      try {
        const res = await fetch("/api/groups/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: group.id }),
        });
        if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
        groupsLoaded = false;
        await loadGroups();
        // Logs that used it must now report it in `missing`.
        invalidateNutritionBelow("groups");
      } catch (err) {
        setBtnBusy(actBtn, "Delete failed", { failed: true });
        console.error(err);
      }
    }
    return;
  }
  const head = e.target.closest(".group-card-head");
  if (!head) return;
  const id = head.closest(".group-card").dataset.id;
  if (groupsExpanded.has(id)) groupsExpanded.delete(id);
  else groupsExpanded.add(id);
  renderGroups();
});

export async function loadGroups() {
  if (groupsLoaded) return;
  groupsLoaded = true;
  try {
    const res = await fetch("/api/groups", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    groupsData = await res.json();
    renderGroups();
  } catch (err) {
    groupsLoaded = false;
    groupsContentEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}
