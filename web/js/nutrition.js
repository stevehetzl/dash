// The Nutrition page's Food tab: the reference table of foods (cards or a
// table), editing and deleting a row, the compare-against row, "Add a food"
// and the tab's Ask Dash helper. setTab in web/js/nav.js calls loadNutrition when
// the tab opens; it fetches once, and again after anything here writes.
import { escapeHtml } from "./format.js";
import { NUTRITION_MAX_PHOTOS, clearAiPanelWhenAllApplied, createAiPanel, downscaleImage } from "./ai-panel.js";
import { NO_VALUE, NUTRITION_GROUP_ORDER, fmtNutrient, nutritionGroupOf, splitMetricLabel } from "./nutrient-format.js";
import {
  LEAD_COLS, createTableConfig, createViewToggle, editRowActions, iconAction, nameEditor, renderNutrientCells,
  renderNutrientTable, renderTableKeepingScroll, rowActions, setBtnBusy, syncPinnedTableRows,
} from "./nutrient-table.js";
import { invalidateNutritionBelow } from "./food-groups.js";
import { SAVED_GROUPS_ENABLED, logsData, logsLoaded, requestLogsForCompare } from "./meal-log.js";
import {
  DEFAULT_TARGETS_ROW_NAMES, compareValues, findCompareRecord, findTargetItem, foodRebaseFactor, parseNutritionCsv,
  renderMacroBar,
} from "./nutrition-format.js";

// Which raw.csv rows are the daily target, min and max. They can be renamed, so
// loadNutrition takes the current names from the server's headers.
const targetsRowNames = { ...DEFAULT_TARGETS_ROW_NAMES };

// Reference table of foods, exported from the "raw" tab of nutrition.xlsm.
// Each row is one food at a stated serving; the ~44 nutrient columns are
// absolute amounts for that serving (not per-100g).
let nutritionLoaded = false;
let nutritionRows = [];
let nutritionCols = [];
let nutritionQuery = "";
const nutritionExpanded = new Set();
const nutritionContentEl = document.getElementById("nutrition-content");
const nutritionCountEl = document.getElementById("nutrition-count");
const nutritionLegendEl = document.getElementById("nutrition-legend");
const nutritionSearchEl = document.getElementById("nutrition-search");

function renderNutritionDetail(item) {
  const groups = new Map();
  for (const c of nutritionCols) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  const blocks = NUTRITION_GROUP_ORDER.filter((g) => groups.has(g)).map((g) => {
    const cells = groups
      .get(g)
      .map((c) => {
        // null is a blank in one of the daily rows: no figure, not a zero.
        const v = item.values[c.i] ?? null;
        return `
          <div class="nutrition-cell${v === 0 || v === null ? " is-zero" : ""}">
            <span class="nutrition-cell-label" title="${escapeHtml(c.raw)}">${escapeHtml(c.label)}</span>
            <span class="nutrition-cell-value">${v === null ? NO_VALUE : fmtNutrient(v)}${c.units ? `<span class="nutrition-cell-units">${escapeHtml(c.units)}</span>` : ""}</span>
          </div>`;
      })
      .join("");
    return `
      <div class="nutrition-group">
        <h4 class="nutrition-group-title">${escapeHtml(g)}</h4>
        <div class="nutrition-grid">${cells}</div>
      </div>`;
  });
  return `<div class="nutrition-detail">${blocks.join("")}
    <div class="nutrition-item-actions">
      <button class="nutrition-delete-btn" data-act="delete-food" type="button">Delete food</button>
      <span class="nutrition-delete-status"></span>
    </div>
  </div>`;
}

function renderNutritionRow(item, i) {
  const open = nutritionExpanded.has(i);
  const serving = [item.size, item.unit].filter(Boolean).join(" ");
  const stat = (label, value, units) =>
    `<span class="nutrition-stat"><span class="nutrition-stat-label">${label}</span>${fmtNutrient(value)}<span class="nutrition-stat-units">${units}</span></span>`;
  return `
    <div class="nutrition-item${open ? " open" : ""}" data-index="${i}">
      <button class="nutrition-row" type="button" aria-expanded="${open}">
        <span class="nutrition-row-main">
          <span class="nutrition-name">${escapeHtml(item.name)}</span>
          <span class="nutrition-serving">${escapeHtml(serving)}</span>
        </span>
        <span class="nutrition-cal">${fmtNutrient(item.calories)}<span class="nutrition-cal-units">cal</span></span>
      </button>
      <div class="nutrition-row-viz">
        ${renderMacroBar(item)}
        <div class="nutrition-stats">
          ${stat("C", item.carbs, "g")}
          ${stat("P", item.protein, "g")}
          ${stat("F", item.fat, "g")}
          ${stat("Fiber", item.fiber, "g")}
          ${stat("Sodium", item.sodium, "mg")}
        </div>
      </div>
      ${open ? renderNutritionDetail(item) : ""}
    </div>`;
}

function renderNutrition() {
  const q = nutritionQuery.trim().toLowerCase();
  // Keep the original index as the identity for expand state, so filtering and
  // sorting never expand the wrong food.
  let list = nutritionRows.map((item, i) => ({ item, i }));
  if (q) list = list.filter(({ item }) => item.name.toLowerCase().includes(q));
  list.sort((a, b) => a.item.name.localeCompare(b.item.name));

  nutritionCountEl.textContent = q ? `${list.length} / ${nutritionRows.length}` : String(nutritionRows.length);
  // The legend explains the macro bar, which only the card view draws.
  nutritionLegendEl.hidden = list.length === 0 || nutritionView.isTable();
  // Mirror image: every row the cog governs is part of the table's header, so
  // it only has something to act on in table view — and only where a search has
  // left a table to draw it on.
  nutritionConfigEl.hidden = !nutritionView.isTable() || list.length === 0;

  if (list.length === 0) {
    nutritionContentEl.innerHTML = `<div class="empty">No foods match “${escapeHtml(nutritionQuery)}”.</div>`;
    return;
  }
  if (nutritionView.isTable()) {
    const cols = nutritionCols.map((c) => ({ key: c.i, raw: c.raw, label: c.label, units: c.units }));
    // Serving size and unit have columns of their own now, so the name cell
    // carries only the name. Edit and Delete ride in the pinned actions column
    // the way a day's rows carry theirs; the row being edited trades them
    // for Save/Cancel and turns its cells into boxes.
    const toRow = ({ item, i }) => {
      const key = foodRowKey(i);
      const editing = nutritionEdits?.key === key;
      const row = {
        name: item.name,
        lead: { size: item.size, unit: item.unit },
        values: item.values,
        actions: editing ? editRowActions(key) : rowActions(key),
      };
      return editing ? nutritionEditRow(row, cols) : row;
    };
    // The target and the min and max either side of it are yardsticks, not
    // foods — lift them out of the A–Z list and pin them under the headers so
    // every column can be read against all three. They come from the unfiltered
    // rows, so searching never scrolls them away. Stacked high to low — max,
    // target, min — so the three read as one descending range.
    const targetItems = ["max", "item", "min"].map((role) => [role, nutritionTargetItem(role)]);
    const pinned = targetItems
      // Each of the three unpins on its own from the cog. `pinnedItems` below is
      // still built from all three, so unpinning one never drops it back into
      // the A–Z list as if it were a food.
      .filter(([role, item]) => item && nutritionConfig[role === "item" ? "target" : role])
      .map(([role, item]) => nutritionTargetsRow(cols, item, role));
    if (nutritionConfig.log) pinned.push(nutritionCompareRow(cols));
    const pinnedItems = new Set(targetItems.map(([, item]) => item).filter(Boolean));
    const rows = list.filter(({ item }) => !pinnedItems.has(item)).map(toRow);
    nutritionContentEl.innerHTML = renderNutrientTable(cols, rows, { pinned });
    syncPinnedTableRows(nutritionContentEl);
    // Only worth the fetch when there's a picker to fill.
    if (nutritionConfig.log) ensureCompareDataLoaded();
    return;
  }
  nutritionContentEl.innerHTML = list.map(({ item, i }) => renderNutritionRow(item, i)).join("");
}

const nutritionView = createViewToggle(
  document.getElementById("nutrition-view"),
  "dash-nutrition-view",
  () => renderNutrition(),
);

// ── Food table: editing a row ─────────────────────────
// Every row in this table is a line in raw.csv — a food, or one of the three
// daily rows — so all of them are edited the same way and go back through the
// same write the add form uses. raw.csv holds one line per item, so there's no
// updating part of a row: a save sends it whole.
//
// One row at a time. `key` addresses it in the rendered table, `item` is the row
// as loaded — the name in it is the one on file, which is what a rename has to
// be told to replace. Values are typed strings keyed by column index. Null the
// rest of the time, which is also what says no row is being edited.
let nutritionEdits = null; // { key, item, name, size, unit, values: { [colIndex]: string } }

// Rows are keyed by their index in nutritionRows; the three daily rows by role,
// since they're pinned out of that list and their names can change.
const foodRowKey = (i) => `food:${i}`;
const targetRowKey = (role) => `target:${role}`;

/** The row a key addresses, whichever kind it is. */
function nutritionRowFor(key) {
  const [kind, ref] = String(key).split(":");
  return kind === "target" ? nutritionTargetItem(ref) : nutritionRows[Number(ref)];
}

/** Open a row for editing, staged exactly as it stands. */
function startNutritionEdit(key, item) {
  nutritionEdits = {
    key,
    item,
    name: item.name,
    size: item.size,
    unit: item.unit,
    // A blank daily-row cell opens as an empty box, and saving it empty leaves
    // it blank — typing a 0 in is how you say the figure really is zero.
    values: Object.fromEntries(
      nutritionCols.map((c) => [c.i, item.values[c.i] == null ? "" : String(item.values[c.i])]),
    ),
  };
}

/**
 * A row turned into its own editor: a box for the name, for the serving and its
 * unit, and one in every nutrient column. Untracked nutrients sit at 0 and stay
 * editable like the rest — a 0 means "not tracked", and which ones those are is
 * often the thing being changed.
 */
function nutritionEditRow(row, cols) {
  const e = nutritionEdits;
  row.nameHtml = nameEditor({ name: e.name, data: 'data-edit="name"', aria: `Name of ${e.item.name}` });
  row.leadHtml = {
    size: `<input class="ntable-qty-input ntable-lead-input" type="number" min="0" step="any"
      value="${escapeHtml(e.size)}" data-edit="size" aria-label="Serving size" />`,
    unit: `<input class="ntable-qty-input ntable-lead-input" type="text"
      value="${escapeHtml(e.unit)}" data-edit="unit" aria-label="Serving unit" />`,
  };
  row.cellsHtml = cols
    .map((c) => `<td><input class="ntable-qty-input ntable-cell-input" type="number" min="0" step="any"
      value="${escapeHtml(e.values[c.key] ?? "")}" data-key="${c.key}"
      aria-label="${escapeHtml(c.label)}" /></td>`)
    .join("");
  return row;
}

const TARGET_ROLE_LABEL = { item: "daily targets", min: "daily minimums", max: "daily maximums" };
// The variant decides the row's colour: the target keeps the accent, the floor
// and the ceiling take a lighter and a darker shade of it.
const TARGET_ROLE_VARIANT = { item: "target", min: "target-min", max: "target-max" };

/**
 * One of the three daily rows, pinned under the headers. Edited like any other
 * row now that the table has an actions column, and from the same one — its
 * controls used to ride in the name cell because there was nowhere else to put
 * three rows' worth of them.
 *
 * No Delete: nothing else identifies these rows, so removing one doesn't lose a
 * food, it unpins the yardstick that every other tab reads its percentages
 * against. Editing the target reaches those tabs too, which is the point.
 */
function nutritionTargetsRow(cols, item, role) {
  const key = targetRowKey(role);
  const editing = nutritionEdits?.key === key;
  const label = TARGET_ROLE_LABEL[role];
  const row = {
    name: item.name,
    lead: { size: item.size, unit: item.unit },
    values: item.values,
    variant: TARGET_ROLE_VARIANT[role],
    // Only the row being edited shows boxes — the other two stay readable, which
    // is the point of having them side by side.
    actions: editing
      ? editRowActions(key)
      : iconAction("edit", "edit", `Edit ${label}`, `data-id="${key}"`),
  };
  return editing ? nutritionEditRow(row, cols) : row;
}

/** The raw.csv row playing one of the three roles, if it's still there. */
function nutritionTargetItem(role = "item") {
  return findTargetItem(nutritionRows, targetsRowNames, role);
}

const nutritionConfigEl = document.getElementById("nutrition-config");
const nutritionConfig = createTableConfig({
  el: nutritionConfigEl,
  btn: document.getElementById("nutrition-config-btn"),
  menu: document.getElementById("nutrition-config-menu"),
  storageKey: "dash-nutrition-table-config",
  defaults: { max: true, target: true, min: true, log: true, logColors: true },
  onChange: () => renderTableKeepingScroll(nutritionContentEl, renderNutrition),
});


/** Edit / Save / Cancel / Delete on a row of the food table. */
async function handleNutritionRowAction(act, btn) {
  const key = btn.dataset.id || "";
  const item = nutritionRowFor(key);
  if (!item) return;
  if (act === "cancel-edits" || act === "edit") {
    // Opening a row drops whatever was staged against another: one row is
    // written at a time, so two half-edited ones can't both be waiting.
    if (act === "cancel-edits") nutritionEdits = null;
    else startNutritionEdit(key, item);
    renderTableKeepingScroll(nutritionContentEl, renderNutrition);
    return;
  }
  if (act === "delete") {
    await deleteNutritionRow(Number(key.split(":")[1]), item, btn);
    return;
  }
  await saveNutritionEdit(btn);
}


/**
 * Ask before a serving redefinition silently re-points everything logged
 * against it. Returns the factor to send, or null to abandon the save.
 */
async function confirmFoodRebase(name, rebase) {
  let count = 0;
  try {
    const res = await fetch(`/api/nutrition/references?item=${encodeURIComponent(name)}`);
    count = (await res.json()).count || 0;
  } catch (err) {
    console.error(err);
  }
  if (!count) return 1; // nothing logged against it — nothing to keep steady
  const entries = `${count} logged ${count === 1 ? "entry" : "entries"}`;
  if (!rebase.factor) {
    return confirm(
      `${name} is used in ${entries}, and its serving has changed.\n\n` +
        `There's no nutrient in common between the old serving and the new one, so the amounts can't be converted.\n\n` +
        `OK saves the food and leaves those quantities as they are — check them yourself.\n` +
        `Cancel leaves everything alone.`,
    ) ? 1 : null;
  }
  const shown = Math.round(rebase.factor * 10000) / 10000;
  const how = rebase.exact ? "from the serving sizes" : `matched on ${rebase.ruler}`;
  return confirm(
    `${name} is used in ${entries}, and its serving has changed.\n\n` +
      `Adjusting keeps the amounts you logged: each quantity is multiplied by ${shown} (${how}).\n\n` +
      `OK adjusts them.\nCancel leaves the food unchanged.`,
  ) ? rebase.factor : null;
}

async function saveNutritionEdit(btn) {
  const edits = nutritionEdits;
  if (!edits) return;
  const item = edits.item;
  // Written whole: raw.csv holds one line per item, so there's no such thing as
  // updating part of a row. Whatever a box was left empty goes back as what the
  // row already had — a blank unit would strip "day" off a daily row.
  const food = {
    Item: edits.name.trim() || item.name,
    "Serving Size": edits.size || item.size || 1,
    "Serving Unit": edits.unit.trim() || item.unit,
  };
  // Foods take a 0 for anything left empty (Steve's rule for the CSV). The three
  // daily rows don't: an empty box there is "no figure for this nutrient", and
  // sending a 0 would turn every dash in the row into a target of zero.
  const keepBlanks = String(edits.key).startsWith("target:");
  const cell = (v) => (keepBlanks && String(v ?? "").trim() === "" ? "" : Number(v) || 0);
  const nextValues = Object.fromEntries(nutritionCols.map((c) => [c.i, cell(edits.values[c.i])]));
  for (const c of nutritionCols) food[c.raw] = nextValues[c.i];

  // Asked before anything is written, so Cancel really does leave the row alone.
  const rebase = foodRebaseFactor(item, food, nextValues, nutritionCols);
  let rescale = 1;
  // A factor of 1 is a serving renamed rather than redefined — a bag that is
  // the 8 oz it replaced. Nothing to adjust, so nothing to ask about.
  if (rebase && rebase.factor !== 1) {
    setBtnBusy(btn, "Checking…");
    rescale = await confirmFoodRebase(item.name, rebase);
    if (rescale == null) {
      // Redrawn rather than left as it was: the button is still disabled, and
      // the row stays open on the edits that were staged.
      renderTableKeepingScroll(nutritionContentEl, renderNutrition);
      return;
    }
  }

  setBtnBusy(btn, "Saving…");
  try {
    const res = await fetch("/api/nutrition/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // `replaceItem` is the row on file. Under a new name the server has to be
      // told which row is being replaced, or it would write a second one — and
      // it moves any pointer at this row across with the rename, quantities
      // included when the serving was redefined.
      body: JSON.stringify({ food, replace: true, replaceItem: item.name, rescale }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    nutritionEdits = null;
    nutritionLoaded = false;
    await loadNutrition();
    // Groups and Meal Log resolve foods by name and read the target row as the
    // thing their percentages are of, so both have to fetch again — a changed
    // figure here changes every total built on it.
    invalidateNutritionBelow("foods");
  } catch (err) {
    setBtnBusy(btn, "Save failed", { failed: true });
    console.error(err);
  }
}

async function deleteNutritionRow(index, item, btn) {
  // The icon can't say "confirm" without the column changing width mid-click,
  // so the confirmation is a dialog — the same way a day is deleted.
  if (!confirm(`Delete the food ${item.name}? It goes out of raw.csv.`)) return;
  setBtnBusy(btn, "Deleting…");
  try {
    const res = await fetch("/api/nutrition/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The name is the guard: indices shift, and the server refuses a row whose
      // name isn't the one being deleted rather than taking out its neighbour.
      body: JSON.stringify({ index, item: item.name }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    // Row indices shift after a delete, so nothing keyed by one survives it.
    nutritionExpanded.clear();
    nutritionEdits = null;
    nutritionLoaded = false;
    await loadNutrition();
    invalidateNutritionBelow("foods");
  } catch (err) {
    setBtnBusy(btn, "Delete failed", { failed: true });
    console.error(err);
  }
}

// ── Food table: compare-against row ───────────────────
// A third pinned row whose "item" is a picker over every saved group and food
// log. Choosing one drops its totals into the row, so a composed group can
// be read against the targets above it and the raw foods below it.
// `group:<id>` / `log:<id>` — the two id spaces are separate.
let nutritionCompareId = "";
try { nutritionCompareId = localStorage.getItem("dash-nutrition-compare") || ""; } catch {}
function ensureCompareDataLoaded() {
  requestLogsForCompare(() => { if (nutritionView.isTable()) renderNutrition(); });
}

/** The chosen record, or null. Totals are keyed by header name, not index. */
function compareRecord() {
  return findCompareRecord(nutritionCompareId, logsData);
}

/**
 * The daily floor and ceiling the compare row is judged against — the same pair
 * the Food Logs tab reads a log against, so a log picked here flags the
 * same nutrients it does over there. Read live rather than passed in: the three
 * daily rows are editable, and a save re-renders off these.
 */
function nutritionCompareBounds() {
  // Off from the cog means the row draws in plain numbers: a group is a part of
  // a day, so reading one against a whole day's bounds flags nearly every
  // column of it, which is noise unless a log is what's in the picker.
  if (!nutritionConfig.logColors) return null;
  const min = nutritionTargetItem("min")?.values;
  const max = nutritionTargetItem("max")?.values;
  return min || max ? { min, max } : null;
}

function nutritionCompareRow(cols) {
  const groups = [...(logsData.groups || [])].sort((a, b) => a.name.localeCompare(b.name));
  const logs = [...(logsData.logs || [])].sort((a, b) => a.name.localeCompare(b.name));
  const opt = (value, label) =>
    `<option value="${escapeHtml(value)}"${value === nutritionCompareId ? " selected" : ""}>${escapeHtml(label)}</option>`;
  const group = (label, items, kind) =>
    items.length ? `<optgroup label="${label}">${items.map((r) => opt(`${kind}:${r.id}`, r.name)).join("")}</optgroup>` : "";

  const what = SAVED_GROUPS_ENABLED ? "a meal or a log" : "a log";
  const select = `<select class="ntable-compare-select" aria-label="Compare ${what}">
      <option value="">${logsLoaded ? `Compare ${what}…` : "Loading…"}</option>
      ${SAVED_GROUPS_ENABLED ? group("Meals", groups, "group") : ""}
      ${group("Logs", logs, "log")}
    </select>`;
  return {
    nameHtml: select,
    values: compareValues(cols, compareRecord()?.totals),
    bounds: nutritionCompareBounds(),
    variant: "compare",
  };
}

// Refill in place rather than re-rendering: a full re-render would rebuild the
// <select> mid-interaction and drop focus.
nutritionContentEl?.addEventListener("change", (e) => {
  const sel = e.target.closest(".ntable-compare-select");
  if (!sel) return;
  nutritionCompareId = sel.value;
  try { localStorage.setItem("dash-nutrition-compare", nutritionCompareId); } catch {}
  const row = sel.closest("tr");
  const cols = nutritionCols.map((c) => ({ key: c.i, raw: c.raw, label: c.label, units: c.units }));
  // Everything the row draws from its values — but not the actions cell, which
  // sits ahead of the name and holds the row's place at the left edge.
  row.querySelectorAll("td:not(.ntable-actions)").forEach((td) => td.remove());
  row.querySelector(".ntable-name").insertAdjacentHTML(
    "afterend",
    // The empty Serving/Unit pair goes back with them: this row has nothing to
    // put there, but dropping the cells slides every nutrient two columns left
    // of the header it belongs under.
    LEAD_COLS.map(() => `<td class="ntable-lead"></td>`).join("") +
      renderNutrientCells(cols, compareValues(cols, compareRecord()?.totals), nutritionCompareBounds()),
  );
  syncPinnedTableRows(nutritionContentEl);
});

nutritionSearchEl?.addEventListener("input", () => {
  nutritionQuery = nutritionSearchEl.value;
  renderNutrition();
});
// Typed straight into the staged map. No repaint: the row's numbers aren't read
// from anywhere else while it's open, and re-rendering would take the caret out
// of the box mid-figure.
nutritionContentEl?.addEventListener("input", (e) => {
  if (!nutritionEdits) return;
  // The name, the serving and its unit carry what they are; a nutrient cell
  // carries which column it's in.
  const field = e.target.closest("[data-edit]");
  if (field) {
    nutritionEdits[field.dataset.edit] = e.target.value;
    return;
  }
  const cell = e.target.closest(".ntable-cell-input");
  if (cell) nutritionEdits.values[cell.dataset.key] = e.target.value;
});

// Enter commits the row, Escape drops it — the two things the keyboard should do
// in a box with Save and Cancel beside it.
nutritionContentEl?.addEventListener("keydown", (e) => {
  if (!nutritionEdits || (e.key !== "Enter" && e.key !== "Escape")) return;
  if (!e.target.closest(".ntable-name-input, .ntable-qty-input")) return;
  e.preventDefault();
  const act = e.key === "Enter" ? "save-edits" : "cancel-edits";
  nutritionContentEl.querySelector(`[data-act="${act}"]`)?.click();
});

nutritionContentEl?.addEventListener("click", async (e) => {
  const rowBtn = e.target.closest(
    '[data-act="edit"], [data-act="delete"], [data-act="save-edits"], [data-act="cancel-edits"]',
  );
  if (rowBtn) {
    await handleNutritionRowAction(rowBtn.dataset.act, rowBtn);
    return;
  }
  // Delete takes two clicks — the first arms it, the second commits.
  const del = e.target.closest('[data-act="delete-food"]');
  if (del) {
    const itemEl = del.closest(".nutrition-item");
    const i = Number(itemEl.dataset.index);
    const food = nutritionRows[i];
    const statusEl = itemEl.querySelector(".nutrition-delete-status");
    if (del.dataset.armed !== "1") {
      del.dataset.armed = "1";
      del.textContent = "Confirm delete";
      del.classList.add("armed");
      statusEl.textContent = `Remove “${food.name}” from raw.csv?`;
      return;
    }
    del.disabled = true;
    del.textContent = "Deleting…";
    try {
      const res = await fetch("/api/nutrition/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index: i, item: food.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      // Row indices shift after a delete, so drop all expansion state.
      nutritionExpanded.clear();
      nutritionLoaded = false;
      await loadNutrition();
      // Groups resolve foods by name; a deleted food must show as missing, and
      // the logs built on those groups have to drop it from their totals too.
      invalidateNutritionBelow("foods");
    } catch (err) {
      del.disabled = false;
      del.dataset.armed = "";
      del.classList.remove("armed");
      del.textContent = "Delete food";
      statusEl.textContent = err.message;
    }
    return;
  }

  const row = e.target.closest(".nutrition-row");
  if (!row) return;
  const i = Number(row.closest(".nutrition-item").dataset.index);
  if (nutritionExpanded.has(i)) nutritionExpanded.delete(i);
  else nutritionExpanded.add(i);
  renderNutrition();
});

// ── Add a food ────────────────────────────────────────
// Text and/or photos go to the server, which researches the nutrients and
// proposes a row. Several photos describe ONE food — package front, nutrition
// panel, ingredients. Nothing is written until Steve confirms in the review card.
const nutritionAddBtn = document.getElementById("nutrition-add-btn");
const nutritionAddEl = document.getElementById("nutrition-add");
const nutritionAddTextEl = document.getElementById("nutrition-add-text");
const nutritionAddFileEl = document.getElementById("nutrition-add-file");
const nutritionPhotoNameEl = document.getElementById("nutrition-photo-name");
const nutritionPhotoClearEl = document.getElementById("nutrition-photo-clear");
const nutritionPhotoListEl = document.getElementById("nutrition-photo-list");
const nutritionLookupBtn = document.getElementById("nutrition-lookup-btn");
const nutritionAddStatusEl = document.getElementById("nutrition-add-status");
const nutritionReviewEl = document.getElementById("nutrition-review");

// { name, data } per photo, in the order they were picked.
let nutritionPhotos = [];
let nutritionProposed = null;


// A lookup needs something to go on, so the button stays dead until there's a
// description or a photo — and stays dead while one is already running.
let nutritionLookupBusy = false;

function syncNutritionLookupBtn() {
  nutritionLookupBtn.disabled =
    nutritionLookupBusy || !(nutritionAddTextEl.value.trim() || nutritionPhotos.length);
}

function setNutritionAddBusy(busy, msg = "") {
  nutritionLookupBusy = busy;
  syncNutritionLookupBtn();
  nutritionLookupBtn.textContent = busy ? "Looking up…" : "Submit";
  nutritionAddStatusEl.textContent = msg;
  nutritionAddStatusEl.classList.toggle("error", !busy && Boolean(msg) && nutritionAddStatusEl.dataset.kind === "error");
}

// Thumbnails with a per-photo remove, plus a count so it's obvious how many
// went into the lookup.
function renderNutritionPhotos() {
  nutritionPhotoListEl.innerHTML = nutritionPhotos
    .map(
      (p, i) => `<div class="nutrition-photo-thumb">
        <img src="${escapeHtml(p.data)}" alt="${escapeHtml(p.name)}" />
        <button class="nutrition-photo-remove" type="button" data-index="${i}" title="Remove ${escapeHtml(p.name)}" aria-label="Remove ${escapeHtml(p.name)}">×</button>
      </div>`
    )
    .join("");
  nutritionPhotoListEl.hidden = nutritionPhotos.length === 0;
  nutritionPhotoNameEl.textContent = nutritionPhotos.length
    ? `${nutritionPhotos.length} photo${nutritionPhotos.length === 1 ? "" : "s"}`
    : "";
  nutritionPhotoClearEl.hidden = nutritionPhotos.length === 0;
  syncNutritionLookupBtn();
}

function clearNutritionPhoto() {
  nutritionPhotos = [];
  nutritionAddFileEl.value = "";
  renderNutritionPhotos();
}

function resetNutritionAdd() {
  nutritionAddTextEl.value = "";
  clearNutritionPhoto(); // also re-syncs the lookup button
  nutritionReviewEl.hidden = true;
  nutritionReviewEl.innerHTML = "";
  nutritionProposed = null;
  nutritionAddStatusEl.textContent = "";
}

// Set where the panel is built, below — the two panels in this header are one
// at a time, so each has to be able to close the other.
let nutritionAiPanel = null;

function setNutritionAddOpen(open) {
  nutritionAddEl.hidden = !open;
  nutritionAddBtn.classList.toggle("open", open);
  if (!open) return;
  nutritionAiPanel?.close();
  nutritionAddTextEl.focus();
}

nutritionAddBtn?.addEventListener("click", () => setNutritionAddOpen(nutritionAddEl.hidden));

nutritionAddTextEl?.addEventListener("input", syncNutritionLookupBtn);

// Picks append rather than replace, so a camera shot and a gallery pick can be
// combined — which means clearing the input each time, or re-picking the same
// file fires no `change` event.
nutritionAddFileEl?.addEventListener("change", async () => {
  const files = [...(nutritionAddFileEl.files || [])];
  nutritionAddFileEl.value = "";
  if (!files.length) return;
  const room = NUTRITION_MAX_PHOTOS - nutritionPhotos.length;
  if (room <= 0) {
    nutritionAddStatusEl.dataset.kind = "error";
    setNutritionAddBusy(false, `Up to ${NUTRITION_MAX_PHOTOS} photos.`);
    return;
  }
  try {
    for (const file of files.slice(0, room)) {
      nutritionPhotos.push({ name: file.name, data: await downscaleImage(file) });
    }
    nutritionAddStatusEl.dataset.kind = "";
    setNutritionAddBusy(false, files.length > room ? `Only the first ${room} were added — max ${NUTRITION_MAX_PHOTOS} photos.` : "");
  } catch (err) {
    nutritionAddStatusEl.dataset.kind = "error";
    setNutritionAddBusy(false, err.message);
  }
  renderNutritionPhotos();
});

nutritionPhotoClearEl?.addEventListener("click", clearNutritionPhoto);

nutritionPhotoListEl?.addEventListener("click", (e) => {
  const btn = e.target.closest(".nutrition-photo-remove");
  if (!btn) return;
  nutritionPhotos.splice(Number(btn.dataset.index), 1);
  renderNutritionPhotos();
});

function renderNutritionReview({ record, header, duplicate, sources, notes }) {
  // Headers carry their units — "Carbs (g)", not "carbs" — so match on the
  // label part, the same way the food table does.
  const colFor = (name) =>
    header.find((h) => splitMetricLabel(h.trim()).label.toLowerCase() === name.toLowerCase());
  const val = (name) => record[colFor(name)?.trim()] ?? "0";
  const serving = [val("serving size"), val("serving unit")].filter(Boolean).join(" ");
  const macro = (label, name, units) =>
    `<span class="nutrition-stat"><span class="nutrition-stat-label">${label}</span>${escapeHtml(val(name))}<span class="nutrition-stat-units">${units}</span></span>`;

  const identity = ["item", "serving size", "serving unit", "servings"];
  const nutrientCols = header.filter((h) => !identity.includes(h.trim().toLowerCase()));
  const nonZero = nutrientCols.filter((h) => parseFloat(record[h.trim()]) > 0).length;

  // Full breakdown, grouped like the food table — so the lookup can be used
  // just to look, without adding anything.
  const groups = new Map();
  for (const col of nutrientCols) {
    const { label, units } = splitMetricLabel(col.trim());
    const g = nutritionGroupOf(label);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ col, label, units });
  }
  const detail = NUTRITION_GROUP_ORDER.filter((g) => groups.has(g))
    .map((g) => {
      const cells = groups
        .get(g)
        .map(({ col, label, units }) => {
          const v = parseFloat(record[col.trim()]) || 0;
          return `<div class="nutrition-cell${v === 0 ? " is-zero" : ""}">
            <span class="nutrition-cell-label" title="${escapeHtml(col.trim())}">${escapeHtml(label)}</span>
            <span class="nutrition-cell-value">${fmtNutrient(v)}${units ? `<span class="nutrition-cell-units">${escapeHtml(units)}</span>` : ""}</span>
          </div>`;
        })
        .join("");
      return `<div class="nutrition-group"><h4 class="nutrition-group-title">${escapeHtml(g)}</h4><div class="nutrition-grid">${cells}</div></div>`;
    })
    .join("");

  return `
    <div class="nutrition-review-head">
      <div>
        <div class="nutrition-review-name">${escapeHtml(val("item"))}</div>
        <div class="nutrition-review-serving">${escapeHtml(serving)} · 1 serving · ${nonZero} of ${nutrientCols.length} nutrients found</div>
      </div>
      <div class="nutrition-review-cal">${escapeHtml(val("calories"))}<span class="nutrition-cal-units">cal</span></div>
    </div>
    <div class="nutrition-stats nutrition-review-stats">
      ${macro("C", "carbs", "g")}${macro("P", "protein", "g")}${macro("F", "fat", "g")}
      ${macro("Fiber", "fiber", "g")}${macro("Sodium", "sodium", "mg")}
    </div>
    ${notes ? `<div class="nutrition-review-notes">${escapeHtml(notes)}</div>` : ""}
    ${sources.length ? `<div class="nutrition-review-sources">Sources: ${escapeHtml(sources.join(" · "))}</div>` : ""}
    <div class="nutrition-detail nutrition-review-detail">${detail}</div>
    ${duplicate ? `<div class="nutrition-review-dupe">“${escapeHtml(duplicate)}” is already in the table. Adding will create a second row unless you replace it.</div>` : ""}
    <div class="nutrition-review-actions">
      <button class="nutrition-save-btn" id="nutrition-save-btn" type="button">Add to CSV</button>
      ${duplicate ? `<button class="nutrition-replace-btn" id="nutrition-replace-btn" type="button">Replace existing</button>` : ""}
      <button class="nutrition-cancel-btn" id="nutrition-cancel-btn" type="button">Discard</button>
      <span class="nutrition-add-status" id="nutrition-save-status"></span>
    </div>`;
}

async function commitNutritionFood(replace) {
  const statusEl = document.getElementById("nutrition-save-status");
  const saveBtn = document.getElementById("nutrition-save-btn");
  const replaceBtn = document.getElementById("nutrition-replace-btn");
  if (saveBtn) saveBtn.disabled = true;
  if (replaceBtn) replaceBtn.disabled = true;
  if (statusEl) statusEl.textContent = "Saving…";
  try {
    const res = await fetch("/api/nutrition/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ food: nutritionProposed.record, replace }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    resetNutritionAdd();
    nutritionAddStatusEl.dataset.kind = "ok";
    nutritionAddStatusEl.textContent = `Added ${data.item}.`;
    // Re-read the CSV so the new food shows up in the list immediately.
    nutritionLoaded = false;
    await loadNutrition();
    // A replace changes values groups and logs already summed.
    invalidateNutritionBelow("foods");
  } catch (err) {
    if (saveBtn) saveBtn.disabled = false;
    if (replaceBtn) replaceBtn.disabled = false;
    if (statusEl) statusEl.textContent = err.message;
  }
}

nutritionReviewEl?.addEventListener("click", (e) => {
  if (e.target.id === "nutrition-save-btn") commitNutritionFood(false);
  else if (e.target.id === "nutrition-replace-btn") commitNutritionFood(true);
  else if (e.target.id === "nutrition-cancel-btn") resetNutritionAdd();
});

nutritionLookupBtn?.addEventListener("click", async () => {
  const text = nutritionAddTextEl.value.trim();
  nutritionReviewEl.hidden = true;
  nutritionAddStatusEl.dataset.kind = "";
  setNutritionAddBusy(true, "Checking multiple sources — this can take a minute.");
  try {
    const res = await fetch("/api/nutrition/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, images: nutritionPhotos.map((p) => p.data) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    nutritionProposed = data;
    nutritionReviewEl.innerHTML = renderNutritionReview(data);
    nutritionReviewEl.hidden = false;
    setNutritionAddBusy(false, "");
  } catch (err) {
    nutritionAddStatusEl.dataset.kind = "error";
    setNutritionAddBusy(false, err.message);
  }
});


// ── Food tab helper ───────────────────────────────────
// Open-ended questions about the table — what's low, where a nutrient comes
// from — and, when asked for a change, proposed rows. The daily target/min/max
// rows are the usual subject.
let nutritionAiProposals = [];

const NUTRITION_AI_ROLE_LABEL = { item: "daily target row", min: "daily minimum row", max: "daily maximum row" };

// A proposal is a whole row, but showing all 50 columns buries what moved — so
// an existing row shows only what changed, old → new, and a new row shows what
// it would carry.
function renderNutritionAiProposal(p, i) {
  const identity = ["item", "serving size", "serving unit", "servings"];
  const cells = p.changes
    .filter((c) => p.exists || identity.includes(c.col.toLowerCase()) || parseFloat(c.to) !== 0)
    .map((c) => {
      const { label, units } = splitMetricLabel(c.col);
      return `<div class="nutrition-diff-cell">
        <span class="nutrition-diff-label" title="${escapeHtml(c.col)}">${escapeHtml(label)}</span>
        <span class="nutrition-diff-values">
          ${p.exists ? `<span class="nutrition-diff-from">${escapeHtml(String(c.from ?? ""))}</span><span class="nutrition-diff-arrow">→</span>` : ""}
          <span class="nutrition-diff-to">${escapeHtml(c.to)}${units ? `<span class="nutrition-cell-units">${escapeHtml(units)}</span>` : ""}</span>
        </span>
      </div>`;
    })
    .join("");

  const badge = p.role
    ? `<span class="nutrition-diff-badge">${escapeHtml(NUTRITION_AI_ROLE_LABEL[p.role] || p.role)}</span>`
    : p.exists
      ? ""
      : `<span class="nutrition-diff-badge is-new">new row</span>`;

  return `<div class="nutrition-diff" data-index="${i}">
    <div class="nutrition-diff-head">
      <span class="nutrition-diff-name">${escapeHtml(p.item)}</span>
      ${badge}
      <span class="nutrition-diff-count">${p.exists ? `${p.changes.length} change${p.changes.length === 1 ? "" : "s"}` : "would be added"}</span>
    </div>
    ${p.reason ? `<div class="nutrition-diff-reason">${escapeHtml(p.reason)}</div>` : ""}
    <div class="nutrition-diff-grid">${cells}</div>
    <div class="nutrition-review-actions">
      <button class="nutrition-save-btn nutrition-diff-apply" type="button" data-index="${i}">${p.exists ? "Apply to CSV" : "Add to CSV"}</button>
      <span class="nutrition-add-status" data-status="${i}"></span>
    </div>
  </div>`;
}

function renderNutritionAiResult({ answer, sources, proposals }) {
  const body = answer
    ? window.marked
      ? window.marked.parse(answer)
      : `<pre>${escapeHtml(answer)}</pre>`
    : `<p class="muted">No answer came back.</p>`;
  return `
    <div class="nutrition-ai-answer">${body}</div>
    ${sources.length ? `<div class="nutrition-review-sources">Sources: ${escapeHtml(sources.join(" · "))}</div>` : ""}
    ${proposals.length ? `<div class="nutrition-ai-proposals">
      <h4 class="nutrition-ai-proposals-title">Proposed changes — nothing is written until you apply</h4>
      ${proposals.map(renderNutritionAiProposal).join("")}
    </div>` : ""}`;
}

// Proposals go through the same commit endpoint as a reviewed food, so an
// applied row is normalized — and a target-row rename moves its pointer —
// exactly as it would from the Add food panel.
async function applyNutritionAiProposal(index, resultEl) {
  const p = nutritionAiProposals[index];
  if (!p) return;
  const card = resultEl.querySelector(`.nutrition-diff[data-index="${index}"]`);
  const btn = card?.querySelector(".nutrition-diff-apply");
  const statusEl = card?.querySelector(`[data-status="${index}"]`);
  if (btn) btn.disabled = true;
  if (statusEl) statusEl.textContent = "Saving…";
  try {
    const res = await fetch("/api/nutrition/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ food: p.record, replace: p.exists, replaceItem: p.replaceItem }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (statusEl) statusEl.textContent = `Saved ${data.item}.`;
    if (btn) btn.textContent = "Applied";
    card?.classList.add("is-applied");
    clearAiPanelWhenAllApplied(nutritionAiPanel, resultEl);
    nutritionLoaded = false;
    await loadNutrition();
    // Targets and food values both feed the groups and logs below.
    invalidateNutritionBelow("foods");
  } catch (err) {
    if (btn) btn.disabled = false;
    if (statusEl) statusEl.textContent = err.message;
  }
}

nutritionAiPanel = createAiPanel({
  prefix: "nutrition-ai",
  endpoint: "/api/nutrition/assist",
  busyText: "Working through the table — this can take a minute or two.",
  onOpen: () => setNutritionAddOpen(false),
  onData: (data) => {
    nutritionAiProposals = Array.isArray(data?.proposals) ? data.proposals : [];
  },
  render: (data) =>
    renderNutritionAiResult({
      answer: data.answer || "",
      sources: Array.isArray(data.sources) ? data.sources : [],
      proposals: nutritionAiProposals,
    }),
  onApply: (e, resultEl) => {
    const btn = e.target.closest(".nutrition-diff-apply");
    if (btn) applyNutritionAiProposal(Number(btn.dataset.index), resultEl);
  },
});

export async function loadNutrition() {
  if (nutritionLoaded) return;
  nutritionLoaded = true;
  try {
    const res = await fetch("/api/nutrition", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Which rows are the target, min and max — they can be renamed, so the
    // server is the one that knows. Older responses don't carry them; the
    // defaults still hold.
    for (const [role, header] of [["item", "X-Targets-Item"], ["min", "X-Targets-Min"], ["max", "X-Targets-Max"]]) {
      const named = res.headers.get(header);
      if (named) targetsRowNames[role] = decodeURIComponent(named);
    }
    const { cols, items } = parseNutritionCsv(await res.text(), targetsRowNames);
    if (items.length === 0) {
      nutritionContentEl.innerHTML = `<div class="empty">No foods in nutrition/raw.csv.</div>`;
      return;
    }
    nutritionCols = cols;
    nutritionRows = items;
    renderNutrition();
  } catch (err) {
    nutritionLoaded = false;
    nutritionContentEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}
