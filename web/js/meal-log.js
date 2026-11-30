// ── Meal Log tab ──────────────────────────────────────
// The Meal Log (food-logs) tab: its cards and table, the log builder, the
// settings cog, undoing a delete, and the tab's AI helper. Moved out of app.js;
// it shares the food-row pieces with food-groups.js, and food-drag.js drags
// rows between its groups.
//
// food-groups.js imports back from here, so the two are a cycle and either may
// be evaluated first: what this module runs at load time may use only
// food-groups.js's function declarations (hoisted), never its let/const.
import { clearAiPanelWhenAllApplied, createAiPanel } from "./ai-panel.js";
import {
  DRAG_GRIP_ICON, GROUP_SUMMARY_COLS, createCombobox, foodDragAttrs, foodDropAttrs, foodLead,
  foodListSummary, foodRowControls, foodRowName, invalidateGroups, itemsTotals, postGroupItems, removeRowAction,
  renderGroupMacroBar, renderGroupSummaryStats, renderTotalsDetail, saveGroupItems,
} from "./food-groups.js";
import { escapeHtml } from "./format.js";
import { fmtNutrient, isDatalistPick, scaledFoodValues, scaledValues, steppedQty, typedQty } from "./nutrient-format.js";
import {
  CARET_ICON, createTableConfig, createViewToggle, editRowActions, iconAction, nameEditor, renderNutrientTable,
  renderTableKeepingScroll, rowActions, setBtnBusy, syncExpandAllBtn, syncPinnedTableRows, tableColsFromNames,
  toggleExpandAll,
} from "./nutrient-table.js";

// Saved groups are switched off for now: no tab of their own, and no way to put
// one into a day (see logAddRow). Days that already hold one still
// render it and still total it — this only stops new ones being added.
//
// app.js hides the Groups tab off this flag rather than in the markup so the one
// flag covers both, and so everything downstream of tabBtns — the page/tab maps,
// the home grid, path routing — drops the tab without being told about it separately.
export const SAVED_GROUPS_ENABLED = false;

// ── Log ──────────────────────────────────────────────
// A log is one full intake, with totals cascading up from foods → groups → the
// log. A group is a meal.
//
// A log's name is free-form — a date, "training day", whatever suits — so
// nothing here assumes one covers exactly one calendar day. That's the whole
// reason the word is "log" and not "day": the list holds plans, templates and
// what was actually eaten, and only the name tells them apart.
//
// Its list (nutrition/food-logs.json) holds three kinds of entry:
//
//   { group, qty }               a saved group. Only its id is stored, so
//                                editing the group updates every log using it.
//   { custom, name, items, qty } an ad-hoc group belonging to this day alone —
//                                its foods are kept right here, so it never
//                                reaches the Groups tab or another day.
//   { food, qty }                a food eaten on its own, with no group at all.
//
// A saved group's foods are shared, so they stage and save on their own; the
// other two are part of the day's own list, so they stage there and go in with
// the day's Save.
export let logsLoaded = false;
export let logsData = { logs: [], groups: [], foods: [], nutrientCols: [], targets: null };
let logDraft = null; // { id, name, items: [{ group, qty }] }
const logsExpanded = new Set();

export const logsContentEl = document.getElementById("logs-content");
const logsCountEl = document.getElementById("logs-count");
const logNewBtn = document.getElementById("log-new-btn");
const logUndoBtn = document.getElementById("log-undo-btn");
const logBuilderEl = document.getElementById("log-builder");
const logNameEl = document.getElementById("log-name");
const logGroupSearchEl = document.getElementById("log-group-search");
if (logGroupSearchEl) {
  logGroupSearchEl.placeholder = SAVED_GROUPS_ENABLED ? "Search meals to add…" : "Search foods to add…";
}
const logGroupResultsEl = document.getElementById("log-group-results");
const logItemsEl = document.getElementById("log-items");
const logTotalsEl = document.getElementById("log-totals");
const logSaveBtn = document.getElementById("log-save-btn");
const logCancelBtn = document.getElementById("log-cancel-btn");
const logStatusEl = document.getElementById("log-status");

const logsConfigEl = document.getElementById("logs-config");
// The settings cog (see createTableConfig). No `log` key: the row it would hide
// is the day's own totals line, and its Item cell is the picker for which day
// the table is showing.
const logsConfig = createTableConfig({
  el: logsConfigEl,
  btn: document.getElementById("logs-config-btn"),
  menu: document.getElementById("logs-config-menu"),
  storageKey: "dash-logs-table-config",
  defaults: { max: true, target: true, min: true, logColors: true },
  onChange: () => renderLogsKeepingScroll(),
});

// ── Undoing a delete ──────────────────────────────────
// A deleted log is only gone from food-logs.json — its id, name, notes and list are
// all still here, and saveLog writes a log back under an id it doesn't
// recognise rather than rejecting it. So the delete is reversible in full, but
// the offer is only on screen briefly: it takes the header's spring from New
// template, so it retires itself rather than sitting there for the rest of the
// session.
let logDeleted = null;
let logUndoTimer = null;
const LOG_UNDO_MS = 5000;

function setLogUndo(log) {
  logDeleted = log;
  clearTimeout(logUndoTimer);
  logUndoTimer = null;
  if (!logUndoBtn) return;
  logUndoBtn.hidden = !log;
  if (log) {
    logUndoBtn.textContent = `Undo delete of ${log.name}`;
    logUndoTimer = setTimeout(() => setLogUndo(null), LOG_UNDO_MS);
  }
}

logUndoBtn?.addEventListener("click", async () => {
  const log = logDeleted;
  if (!log) return;
  // Hold the button still for as long as the restore takes — and, if it fails,
  // long enough to read why it did.
  clearTimeout(logUndoTimer);
  logUndoTimer = null;
  setBtnBusy(logUndoBtn, "Restoring…");
  try {
    const res = await fetch("/api/food-logs/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: log.id, name: log.name, notes: log.notes, items: log.items }),
    });
    if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
    logUndoBtn.disabled = false;
    setLogUndo(null);
    logsLoaded = false;
    await loadLogs();
    // Back on screen as the one being looked at — it's the day that was just
    // missing, and landing anywhere else would leave you looking for it.
    selectLog(log.id);
  } catch (err) {
    setBtnBusy(logUndoBtn, `Restore failed — ${err.message}`, { failed: true });
    console.error(err);
  }
});

/** Which of the three kinds of entry a day's list is holding at this row. */
function logItemKind(it) {
  if (it.food) return "food";
  if (it.custom) return "custom";
  return "group";
}

/**
 * An ad-hoc group entry dressed as a group, so every row builder, drag target
 * and food handler below can treat it like one. No `totals` — an ad-hoc group's
 * are computed from its own list (see logGroupTotals), which is the only place
 * its foods exist.
 */
function customGroupOf(it) {
  return { id: it.custom, name: it.name || "", items: it.items || [], custom: true };
}

/**
 * An id for a new ad-hoc group. It only has to be unique among the ids on the
 * page — it addresses rows and staged edits, and the server keeps whatever it's
 * given — so the clock plus a few random characters is enough.
 */
function newCustomGroupId() {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Where an ad-hoc group lives: the day holding it, and its position in that
 * day. Pending edits win over the saved list, so a group staged but not yet
 * saved is still found.
 */
function logCustomEntry(customId) {
  if (!customId) return null;
  for (const m of logsData.logs) {
    const items = logEdits.get(m.id) || m.items || [];
    const index = items.findIndex((it) => it.custom === customId);
    if (index !== -1) return { log: m, index, item: items[index] };
  }
  return null;
}

/** A group by id — saved on the Groups tab, or ad-hoc inside some day. */
export function logGroupById(id) {
  const saved = logsData.groups.find((m) => m.id === id);
  if (saved) return saved;
  const found = logCustomEntry(id);
  return found ? customGroupOf(found.item) : undefined;
}

/** The food table that came with the logs payload — for the third-level rows. */
function logFoodByName(name) {
  return (logsData.foods || []).find((f) => f.name.toLowerCase() === String(name).toLowerCase());
}

/**
 * One entry's contribution to the day, in the draft's own nutrient names. Each
 * kind reaches its numbers differently: a saved group has totals of its own, an
 * ad-hoc one is summed from the foods it carries, a lone food is just itself.
 */
function logDraftItemTotals(it) {
  const cols = logsData.nutrientCols;
  const out = Object.fromEntries(cols.map((c) => [c, 0]));
  const qty = it.qty || 1;
  const add = (values, mult) => {
    for (const c of cols) out[c] += (values?.[c] || 0) * mult;
  };
  if (it.food) add(logFoodByName(it.food)?.values, qty);
  else if (it.custom) for (const f of it.items || []) add(logFoodByName(f.item)?.values, (f.qty || 1) * qty);
  else add(logGroupById(it.group)?.totals, qty);
  return out;
}

/** Live day totals for the draft, summed from each entry's own. */
function logDraftTotals() {
  const totals = {};
  for (const c of logsData.nutrientCols) totals[c] = 0;
  for (const it of logDraft?.items || []) {
    const own = logDraftItemTotals(it);
    for (const c of logsData.nutrientCols) totals[c] += own[c];
  }
  return totals;
}

/**
 * One line of the draft. The builder only adds saved groups, but a day
 * being edited can hold ad-hoc groups and lone foods put there from the table,
 * so all three are listed — and, being in the draft, kept when it's saved.
 */
function logDraftLine(it) {
  if (it.food) {
    const food = logFoodByName(it.food);
    return { name: it.food, sub: food ? "food" : "not in the food table", ok: Boolean(food) };
  }
  if (it.custom) {
    return { name: it.name || "Meal", sub: foodListSummary(it.items || []) || "no foods yet", ok: true };
  }
  const group = logGroupById(it.group);
  // The group's own foods, same line the Groups tab shows — no quantity,
  // since a group eaten twice in a day is two entries here.
  return { name: group ? group.name : it.group, sub: group ? foodListSummary(group.resolved) : "meal no longer exists", ok: Boolean(group) };
}

function renderLogDraft() {
  if (!logDraft) return;
  logItemsEl.innerHTML = logDraft.items.length
    ? logDraft.items
        .map((it, i) => {
          const line = logDraftLine(it);
          const cal = line.ok ? fmtNutrient(logDraftItemTotals(it)["Calories"] || 0) : "—";
          return `
            <div class="group-item${line.ok ? "" : " missing"}" data-i="${i}">
              <span class="group-item-name">${escapeHtml(line.name)}<span class="group-item-serving">${escapeHtml(line.sub)}</span></span>
              <span class="group-item-cal">${cal}<span class="nutrition-cal-units">cal</span></span>
              <button class="group-item-remove" data-act="remove" data-i="${i}" type="button" aria-label="Remove">×</button>
            </div>`;
        })
        .join("")
    : `<div class="group-empty-hint">Search above to add ${SAVED_GROUPS_ENABLED ? "meals" : "foods"} to the log.</div>`;

  const totals = logDraftTotals();
  logTotalsEl.hidden = logDraft.items.length === 0;
  logTotalsEl.innerHTML = `
    <div class="group-totals-head">
      <span class="group-totals-label">Log total</span>
      <span class="group-totals-cal">${fmtNutrient(totals["Calories"] || 0)}<span class="nutrition-cal-units">cal</span></span>
    </div>
    ${renderGroupMacroBar(totals)}
    <div class="nutrition-stats">${renderGroupSummaryStats(totals)}</div>`;
}

// The builder's picker. It searched saved groups; with those off it searches
// foods instead, because a new day still has to be able to start with something
// — the API won't save an empty one — and the groups it's made of are composed
// in the table afterwards.
const logGroupCombo = createCombobox({
  input: logGroupSearchEl,
  list: logGroupResultsEl,
  getItems: (q) => {
    const query = q.trim().toLowerCase();
    const all = SAVED_GROUPS_ENABLED ? logsData.groups : logsData.foods || [];
    return (query ? all.filter((m) => m.name.toLowerCase().includes(query)) : all).slice(0, 50);
  },
  valueOf: (m) => (SAVED_GROUPS_ENABLED ? m.id : m.name),
  renderItem: (m) =>
    `<span>${escapeHtml(m.name)}</span>` +
    `<span class="group-food-meta">${SAVED_GROUPS_ENABLED
      ? `${m.resolved.length} food${m.resolved.length === 1 ? "" : "s"} · ${fmtNutrient(m.totals["Calories"] || 0)} cal`
      : `${escapeHtml(`${m.servingSize} ${m.servingUnit}`.trim())} · ${fmtNutrient(m.values["Calories"] || 0)} cal`}</span>`,
  onSelect: (value) => addToLogDraft(value),
  emptyText: SAVED_GROUPS_ENABLED ? "No meals match." : "No foods match.",
});

function addToLogDraft(value) {
  // Always its own entry — the same group or food twice in a day is two lines.
  logDraft.items.push(SAVED_GROUPS_ENABLED ? { group: value, qty: 1 } : { food: value, qty: 1 });
  logGroupSearchEl.value = "";
  logGroupCombo.close();
  renderLogDraft();
}

function clearLogBuilder() {
  logNameEl.value = "";
  logGroupSearchEl.value = "";
  logGroupResultsEl.innerHTML = "";
  logGroupResultsEl.hidden = true;
  logItemsEl.innerHTML = "";
  logTotalsEl.innerHTML = "";
  logTotalsEl.hidden = true;
  logStatusEl.textContent = "";
}

function openLogBuilder(log) {
  // Whole entries rather than a group id apiece: a day can hold ad-hoc groups
  // and lone foods too, and rebuilding the list from ids would drop them on the
  // next Save.
  logDraft = log
    ? { id: log.id, name: log.name, items: (log.items || []).map((it) => ({ ...it })) }
    : { id: null, name: "", items: [] };
  clearLogBuilder();
  logNameEl.value = logDraft.name;
  renderLogDraft();
  logBuilderEl.hidden = false;
  logAiPanel?.close(); // one panel at a time under this header
  // Editing an existing day, the panel below *is* that day — a button
  // offering a new one beside it only reads as a way to lose the edit. When the
  // panel is building a new one it stays put: it's the toggle that opened it.
  logNewBtn.hidden = Boolean(log);
  logNewBtn.classList.add("open");
  logNameEl.focus();
}

function closeLogBuilder() {
  logDraft = null;
  clearLogBuilder();
  logBuilderEl.hidden = true;
  logNewBtn.hidden = false;
  logNewBtn.classList.remove("open");
}

logNewBtn?.addEventListener("click", () => {
  if (logBuilderEl.hidden) openLogBuilder(null);
  else closeLogBuilder();
});
logCancelBtn?.addEventListener("click", closeLogBuilder);
logNameEl?.addEventListener("input", () => { if (logDraft) logDraft.name = logNameEl.value; });
logItemsEl?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn || !logDraft) return;
  const i = Number(btn.dataset.i);
  const item = logDraft.items[i];
  if (!item) return;
  if (btn.dataset.act !== "remove") return;
  logDraft.items.splice(i, 1);
  renderLogDraft();
});

logSaveBtn?.addEventListener("click", async () => {
  if (!logDraft) return;
  if (!logDraft.name.trim()) { logStatusEl.textContent = "Give the log a name."; return; }
  // No check on the list: a name is enough to create the day, and the groups can
  // be added to it from the table below afterwards.
  logSaveBtn.disabled = true;
  logStatusEl.textContent = "Saving…";
  try {
    const res = await fetch("/api/food-logs/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(logDraft),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    closeLogBuilder();
    logsLoaded = false;
    await loadLogs();
    // The day just saved becomes the one on screen. The table shows a single
    // day at a time, and an empty one saved behind another would look like
    // nothing had happened — this puts it in front of its own add row.
    if (data.log?.id) selectLog(data.log.id);
  } catch (err) {
    logStatusEl.textContent = err.message;
  } finally {
    logSaveBtn.disabled = false;
  }
});

/**
 * One group inside an expanded log: its name, and under it the same food
 * summary the Groups tab shows for that group. Eating a group twice in a day is
 * two of these rows, so there's no quantity to show.
 */
function renderLogGroupRow(r) {
  const foods = foodListSummary(r.foods);
  return `<div class="log-group-row">
    <span class="log-group-main">
      <span class="log-group-name">${escapeHtml(r.name)}</span>
      ${foods ? `<span class="log-group-foods">${escapeHtml(foods)}</span>` : ""}
    </span>
    <span class="log-group-cal">${fmtNutrient(r.calories * (r.qty || 1))}<span class="nutrition-cal-units">cal</span></span>
  </div>`;
}

function renderLogCard(log) {
  const open = logsExpanded.has(log.id);
  const groups = log.resolved.map((r) => r.name).join(", ");
  return `
    <div class="group-card${open ? " open" : ""}" data-id="${escapeHtml(log.id)}">
      <button class="group-card-head" type="button" aria-expanded="${open}">
        <span class="group-card-main">
          <span class="group-card-name">${escapeHtml(log.name)}</span>
          <span class="group-card-foods">${escapeHtml(groups) || "no meals"}</span>
        </span>
        <span class="nutrition-cal">${fmtNutrient(log.totals["Calories"] || 0)}<span class="nutrition-cal-units">cal</span></span>
      </button>
      <div class="nutrition-row-viz">
        ${renderGroupMacroBar(log.totals)}
        <div class="nutrition-stats">${renderGroupSummaryStats(log.totals)}</div>
      </div>
      ${log.missing.length ? `<div class="group-missing">Deleted meals still referenced: ${escapeHtml(log.missing.join(", "))}</div>` : ""}
      ${log.missingFoods.length ? `<div class="group-missing">Foods missing from the table: ${escapeHtml(log.missingFoods.join(", "))}</div>` : ""}
      ${open ? `<div class="log-group-list">${log.resolved.map(renderLogGroupRow).join("")}</div>` : ""}
      ${open ? renderTotalsDetail(log.totals, logsData.nutrientCols, logsData.targets) : ""}
      <div class="group-card-actions">
        <button class="group-edit-btn" data-act="edit" data-id="${escapeHtml(log.id)}" type="button">Edit</button>
        <button class="group-delete-btn" data-act="delete" data-id="${escapeHtml(log.id)}" type="button">Delete</button>
      </div>
    </div>`;
}

// Staged, unsaved group lists by log id. Absent = the day is clean.
const logEdits = new Map();
// Staged day names, by log id — present only while a day is being renamed
// from its own row. Saved by the same Save as its list.
export const logNameEdits = new Map();

/**
 * Stage a change against a day's pending list, without repainting — for
 * edits made while a control of the row still has focus, which a re-render
 * would take away mid-keystroke.
 */
function stageLogItems(logId, fn) {
  const log = logsData.logs.find((m) => m.id === logId);
  if (!log) return;
  const items = (logEdits.get(logId) || log.items || []).map((it) => ({ ...it }));
  logEdits.set(logId, fn(items) || items);
}

/** Stage a change against a day's pending list and repaint. */
export function editLogItems(logId, fn) {
  stageLogItems(logId, fn);
  renderLogsKeepingScroll();
}

// A re-render rebuilds the table, which would otherwise snap back to the first
// column and the top of the list mid-edit.
function renderLogsKeepingScroll() {
  renderTableKeepingScroll(logsContentEl, renderLogs);
}

/**
 * Day totals recomputed locally, so staged edits show before they're saved —
 * both a changed group list and a changed food list one level further down.
 */
function logItemsTotals(cols, items) {
  const totals = {};
  for (const c of cols) totals[c.key] = 0;
  for (const it of items) {
    const own = logEntryValues(cols, it);
    if (!own) continue;
    for (const c of cols) totals[c.key] += (own[c.key] || 0) * (it.qty || 1);
  }
  return totals;
}

/**
 * What one entry of a day contributes per unit — a group's totals, an ad-hoc
 * group's summed foods, or a lone food's own values. Null when the thing it
 * names is gone, which is the row that shows dashes.
 */
function logEntryValues(cols, it) {
  if (it.food) return logFoodByName(it.food)?.values || null;
  const group = it.custom ? customGroupOf(it) : logGroupById(it.group);
  return group ? logGroupTotals(cols, group) : null;
}

function logGroupByName(name) {
  const q = String(name).trim().toLowerCase();
  return logsData.groups.find((m) => m.name.toLowerCase() === q);
}

// Which groups are opened to their foods, keyed by day id and position —
// by position, not group id, since the same group can be listed twice in a day.
const logGroupsExpanded = new Set();

const logGroupKey = (logId, i) => `${logId}::${i}`;

/**
 * Removing a group shifts every later position down by one, which would leave
 * the open keys pointing at the wrong rows. Renumber them instead of clearing,
 * so the groups you had open stay open.
 */
export function shiftLogGroupExpanded(logId, removed) {
  const prefix = `${logId}::`;
  const kept = [];
  for (const key of [...logGroupsExpanded]) {
    if (!key.startsWith(prefix)) continue;
    logGroupsExpanded.delete(key);
    const i = Number(key.slice(prefix.length));
    if (i === removed) continue;
    kept.push(i > removed ? i - 1 : i);
  }
  for (const i of kept) logGroupsExpanded.add(logGroupKey(logId, i));
}

/** The same, for an entry arriving: everything from `at` down moves one place. */
export function insertLogGroupExpanded(logId, at) {
  const prefix = `${logId}::`;
  const kept = [];
  for (const key of [...logGroupsExpanded]) {
    if (!key.startsWith(prefix)) continue;
    logGroupsExpanded.delete(key);
    const i = Number(key.slice(prefix.length));
    kept.push(i >= at ? i + 1 : i);
  }
  for (const i of kept) logGroupsExpanded.add(logGroupKey(logId, i));
}

/**
 * The same renumbering for a group that moved rather than left: `order` is the
 * day's old positions in their new order, so a group that was open at old
 * position `was` is open at wherever that position now sits.
 */
export function reindexLogGroupExpanded(logId, order) {
  const prefix = `${logId}::`;
  const open = new Set();
  for (const key of [...logGroupsExpanded]) {
    if (!key.startsWith(prefix)) continue;
    logGroupsExpanded.delete(key);
    open.add(Number(key.slice(prefix.length)));
  }
  order.forEach((was, now) => {
    if (open.has(was)) logGroupsExpanded.add(logGroupKey(logId, now));
  });
}

/**
 * A group inside a day: its name, as a second disclosure into the foods it
 * holds. No food summary alongside it — the foods have rows of their own one
 * level down, and repeating them as a line of text only crowded the name.
 *
 * There's no quantity here: a day lists what you ate, and eating
 * a group twice is two entries. Rows are addressed by position rather than group
 * id, since the same group can appear more than once.
 *
 * `editing` is the day being edited — Edit clicked, or anything staged against
 * it, adding a food or a group included. Only an ad-hoc group's name answers to
 * it — a saved group is renamed from its card on the Groups tab, and this row
 * only ever reads it.
 */
function logChildControls(logId, it, i, editing) {
  const group = it.custom ? customGroupOf(it) : logGroupById(it.group);
  const name = group ? group.name : it.group;
  const open = logGroupOpen(logId, i, group);
  const rowData = `data-id="${escapeHtml(logId)}" data-i="${i}"`;
  let body;
  if (logCopyingRow(logId, i)) {
    body = logCopyPicker(logId, i, name || "this meal", open, rowData);
  } else if (it.custom && editing) {
    // An ad-hoc group is named right here — it has no card on the Groups tab to
    // be renamed from, and the row is where you decide what it is.
    body = nameEditor({
      name,
      data: `data-log="${escapeHtml(logId)}" data-i="${i}"`,
      placeholder: "Meal",
      aria: "Name of this meal",
      caret: { act: "toggle-group-rows", data: rowData, open, child: true },
    });
  } else if (group) {
    // The caret takes the whole name with it: a saved group's is only ever
    // something to read, and an ad-hoc one's is too until the day's Edit is
    // open. Unnamed, it says what it is rather than showing an empty line.
    body = `<button class="ntable-disclosure ntable-disclosure-child" data-act="toggle-group-rows"
        ${rowData} type="button" aria-expanded="${open}">
        ${CARET_ICON}
        <span class="ntable-name-text${name ? "" : " ntable-name-untitled"}">${escapeHtml(name || "Meal")}</span>
      </button>`;
  } else {
    // A deleted group has nothing to expand into, but it still holds a place in
    // the day, so it keeps its grip like any other row.
    body = `<span class="ntable-name-text">${escapeHtml(name)}</span>`;
  }
  return `<span class="ntable-drag-name"><span class="ntable-drag-handle" data-kind="group"
      title="Drag to reorder this log's meals"
      aria-hidden="true">${DRAG_GRIP_ICON}</span><span class="ntable-drag-name-main">${body}</span></span>`;
}

/**
 * A food eaten on its own, at the same level as the day's groups. Its stepper is
 * the one a food inside a group gets, but what it edits is the day's own list,
 * so it's addressed by position like the group rows around it — and its grip
 * reorders the day rather than moving the food between groups.
 */
function logFoodItemRow(cols, logId, it, i, editing) {
  const food = logFoodByName(it.food);
  const data = `data-id="${escapeHtml(logId)}" data-i="${i}" data-item="${escapeHtml(it.food)}"`;
  return {
    // Dragged as a food, not as a row of the day: it can be picked up into a
    // group as readily as moved along the day, and both are the same gesture.
    nameHtml: foodRowName(it.food, food, { draggable: true }),
    // The amount reads as a figure until the day is being edited, and only then
    // turns into a stepper — a box on every row of a day you're only looking at
    // is an invitation to change it by accident.
    lead: foodLead(food, it.qty),
    leadHtml: editing
      ? { size: foodRowControls({ item: it.food, qty: it.qty }, food, data, { dec: "item-qty-dec", inc: "item-qty-inc" }) }
      : undefined,
    values: scaledFoodValues(cols, food, it.qty),
    actions: removeRowAction("remove-group", `data-id="${escapeHtml(logId)}" data-i="${i}"`, it.food),
    // Three roles: something to pick up, somewhere a food can land in the day's
    // list (at this position), and somewhere a group can land. The index
    // foodDragAttrs carries is this row's place in the day's own entries, since
    // that's the list a loose food is moved around in.
    attrs: `${foodDragAttrs("log", dayFoodOwner(logId), it.food, i)} ` +
      `data-mdrop-owner="${escapeHtml(logId)}" data-mdrop-index="${i}"`,
    variant: "child",
  };
}

/**
 * A group row wears two hats: its own grip reorders the day, and a food dropped
 * onto it moves into that group. Each addresses the row differently — a group by
 * its position in the day, a food by the group it lands in — so they keep
 * separate attribute prefixes and neither reads the other's addresses.
 */
function logGroupRowAttrs(logId, i, group, open) {
  return `data-mdrag-owner="${escapeHtml(logId)}" data-mdrag-index="${i}" ` +
    `data-mdrop-owner="${escapeHtml(logId)}" data-mdrop-index="${i}" ` +
    // A third role, for a food again: the day around this group. See
    // logDayEdgeTarget — the middle of the row goes into the group, the edges
    // either side of it.
    `data-fday-owner="${escapeHtml(dayFoodOwner(logId))}" data-fday-index="${i}"` +
    // Closed, it gives that middle up: with its foods out of sight there's
    // nothing to aim at inside it, and the whole row answers for the day.
    (open ? "" : ` data-fday-only="1"`) +
    (group ? ` ${foodDropAttrs("log", group.id, "start")}` : "");
}

/**
 * The day's own row and its add row, as the two ends of its list — for a group
 * being moved and, since a food can be dropped out of a group and into the day,
 * for a food as well.
 */
function logGroupDropAttrs(logId, pos) {
  return `data-mdrop-owner="${escapeHtml(logId)}" data-mdrop-pos="${pos}" ` +
    foodDropAttrs("log", dayFoodOwner(logId), pos);
}

/**
 * The day itself, as somewhere foods can live. A food with no group around it
 * belongs to the day's own list, so drags name that list as their owner — the
 * prefix keeps it apart from the group ids sharing the same attribute.
 */
const dayFoodOwner = (logId) => `day:${logId}`;
export const logIdOfDayOwner = (owner) => (String(owner || "").startsWith("day:") ? String(owner).slice(4) : null);

// Staged, unsaved food lists by *group* id — a food row belongs to the group, not
// to the day it's being viewed through, so the same group listed twice in a
// day (or open in two days) stages one edit and shows it in both places.
export const logFoodEdits = new Map();

/** A staged edit forces a group open — collapsing would strand it out of sight. */
function logGroupOpen(logId, i, group) {
  return logGroupsExpanded.has(logGroupKey(logId, i)) || (group ? logFoodEdits.has(group.id) : false);
}

/**
 * Stage a change against a group's pending food list and repaint. An ad-hoc
 * group's foods aren't shared with anything, so they stage in the day's own list
 * instead and go in with the day's Save rather than one of their own.
 */
export function editLogGroupFoods(groupId, fn) {
  const custom = logCustomEntry(groupId);
  if (custom) {
    editLogItems(custom.log.id, (items) => {
      const entry = items[custom.index];
      if (!entry) return;
      // The entries were shallow-copied, so the food list has to be cloned
      // before it's edited or the change lands in the saved data too.
      const foods = (entry.items || []).map((f) => ({ ...f }));
      entry.items = fn(foods) || foods;
    });
    return;
  }
  const group = logGroupById(groupId);
  if (!group) return;
  const items = (logFoodEdits.get(groupId) || group.items || []).map((it) => ({ ...it }));
  logFoodEdits.set(groupId, fn(items) || items);
  renderLogsKeepingScroll();
}

/**
 * A group's totals, recomputed from its staged food list when it has one — and
 * always for an ad-hoc group, whose foods only exist in the day's list.
 */
function logGroupTotals(cols, group) {
  const pending = logFoodEdits.get(group.id);
  if (pending) return itemsTotals(cols, pending, logFoodByName);
  if (group.custom) return itemsTotals(cols, group.items, logFoodByName);
  return group.totals;
}

/** True when any group in a day's list has unsaved food edits staged. */
function logHasPendingFoods(items) {
  return items.some((it) => logFoodEdits.has(it.group));
}

/**
 * The saved groups this day has staged food edits against — what its own
 * Save has to write alongside the day, and what its Cancel has to drop. Both
 * lists are read: a group removed from the day since the edit was made still has
 * that edit staged, and Cancel is putting the day back to where both were.
 *
 * Ad-hoc groups aren't here — their foods live in the day's own list, so they
 * stage in `logEdits` and go in with it.
 */
function logStagedGroupIds(log) {
  const ids = new Set();
  for (const list of [logEdits.get(log.id), log.items]) {
    for (const it of list || []) if (it.group && logFoodEdits.has(it.group)) ids.add(it.group);
  }
  return [...ids];
}

/** "Rest day" → "Rest day copy", or the next free number when that's taken. */
function copyName(name, taken) {
  const base = `${name} copy`;
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

/**
 * A food inside a group inside a day — the third level, with the same
 * stepper the Groups tab gives it. Editing here edits the *group*, so it lands in
 * every day that uses it; that's what the Save button's title spells out.
 */
function logFoodControls(groupId, f, i) {
  return foodRowControls(
    f,
    logFoodByName(f.item),
    `data-group="${escapeHtml(groupId)}" data-i="${i}" data-item="${escapeHtml(f.item)}"`,
    { dec: "food-qty-dec", inc: "food-qty-inc" },
  );
}

const LOG_FOOD_LIST_ID = "log-food-options";

/** Same `datalist` reasoning as the Groups tab, over the logs' copy of foods. */
function logAddFoodInput(groupId) {
  return `<input class="ntable-add-input" list="${LOG_FOOD_LIST_ID}" type="text"
      data-group="${escapeHtml(groupId)}" placeholder="+ Add food…"
      autocomplete="off" aria-label="Add a food to this meal" />`;
}

function logFoodDatalist() {
  const foods = [...(logsData.foods || [])].sort((a, b) => a.name.localeCompare(b.name));
  return `<datalist id="${LOG_FOOD_LIST_ID}">${foods
    .map((f) => `<option value="${escapeHtml(f.name)}"></option>`)
    .join("")}</datalist>`;
}

/**
 * A group row's actions: Remove, which drops the group from the day — or, once
 * its foods have been edited, the Save/Cancel for those. Saving here writes the
 * group itself, which every day using it shares; that's what the button's
 * title spells out.
 */
function logGroupActions(logId, i, group, fallbackName) {
  if (group && logFoodEdits.has(group.id)) {
    const data = `data-group="${escapeHtml(group.id)}"`;
    return iconAction("save-group-foods", "save", `Save ${group.name} everywhere it's used`, data, "ntable-icon-go") +
      iconAction("cancel-group-foods", "cancel", "Cancel", data);
  }
  const data = `data-id="${escapeHtml(logId)}" data-i="${i}"`;
  const name = group?.name || fallbackName;
  // Picking where the copy goes: the only way out is choosing a day or backing
  // out, so Remove steps aside for the row's Cancel until one of the two lands.
  if (logCopyingRow(logId, i)) return iconAction("cancel-copy-group", "cancel", "Cancel", data);
  // Always somewhere to copy to, even on the only day on file: the day it's
  // already in counts, which is how you get the same group twice in a morning.
  return removeRowAction("remove-group", data, name) +
    iconAction("copy-group", "copy", `Copy ${name} into a log`, data);
}

// The group row whose "copy to…" picker is open, as { logId, i } — one at a
// time, and only while it's being chosen. Cleared by any repaint that could
// renumber the rows under it: a reload, or switching days.
let logCopyFrom = null;

const logCopyingRow = (logId, i) => logCopyFrom?.logId === logId && logCopyFrom.i === i;

/**
 * Where a copied group is going. A native `<select>` rather than a list of our
 * own, for the same reason the add rows use a `datalist`: the table's wrapper
 * clips anything absolutely positioned inside it, and the browser draws this
 * popup as chrome outside that box.
 *
 * It takes the name cell rather than the actions column, whose width is measured
 * from its contents and pins every row to the left edge — a picker there would
 * widen that column down the whole table.
 */
function logCopyPicker(logId, i, name, open, rowData) {
  // The day it's already in is on the list, said so plainly — a second copy of a
  // group within one day is a real thing to want, and leaving it out would read
  // as the copy having failed.
  const targets = [...logsData.logs].sort((a, b) => a.name.localeCompare(b.name));
  return `<span class="ntable-name-edit">
    <button class="ntable-disclosure ntable-disclosure-caret ntable-disclosure-child"
      data-act="toggle-group-rows" ${rowData} type="button" aria-expanded="${open}"
      aria-label="Show foods">${CARET_ICON}</button>
    <select class="ntable-copy-select" data-id="${escapeHtml(logId)}" data-i="${i}"
      aria-label="Log to copy ${escapeHtml(name)} into">
      <option value="">Copy ${escapeHtml(name)} into…</option>
      ${targets.map((m) => `<option value="${escapeHtml(m.id)}">
        ${escapeHtml(m.name)}${m.id === logId ? " (this one, again)" : ""}</option>`).join("")}
    </select>
  </span>`;
}

/**
 * A day's entry, copied for another day. An ad-hoc group belongs to whichever
 * day holds it and is found by scanning them all for its id (logCustomEntry),
 * so the copy needs one of its own — two days sharing an id would both answer
 * for the same row, and editing either would land in the first.
 */
function copyLogEntry(it) {
  if (!it.custom) return { ...it };
  return { ...it, custom: newCustomGroupId(), items: (it.items || []).map((f) => ({ ...f })) };
}

/** Show a day in the table, keeping the picker and what's stored in step. */
function selectLog(id) {
  logsSelectedId = id;
  logCopyFrom = null;
  try { localStorage.setItem("dash-logs-selected", id); } catch {}
  renderLogs();
}

/**
 * The food rows under one group of a day — the steppers, a Remove per row,
 * and the picker for another food, always live, exactly as the Groups tab has
 * them. Nothing here reaches the server: edits stage against the group until the
 * Save in the group row's own actions.
 *
 * The nutrient cells carry the group's quantity, so they read as this day's
 * contribution; the stepper stays in the group's own amounts, since that's what
 * gets saved back to the group.
 */
function logGrandchildRows(cols, group, groupQty, editing) {
  const items = logFoodEdits.get(group.id) || group.items || [];
  const rows = items.map((f, i) => ({
    nameHtml: foodRowName(f.item, logFoodByName(f.item), { draggable: true }),
    // The stepper edits the group's own amount, so it takes the Serving column;
    // the unit beside it still describes what this day contributes. Outside the
    // day's edit mode the amount is a figure to read, same as every other row.
    lead: foodLead(logFoodByName(f.item), (f.qty || 1) * groupQty),
    leadHtml: editing ? { size: logFoodControls(group.id, f, i) } : undefined,
    values: scaledFoodValues(cols, logFoodByName(f.item), (f.qty || 1) * groupQty),
    // Out in the actions column with every other row's Remove, and addressed by
    // position, since the group can list the same food twice.
    actions: removeRowAction(
      "remove-group-food",
      `data-group="${escapeHtml(group.id)}" data-i="${i}"`,
      f.item,
    ),
    attrs: foodDragAttrs("log", group.id, f.item, i),
    variant: "grandchild",
  }));
  rows.push({
    nameHtml: logAddFoodInput(group.id),
    values: null,
    actions: "",
    attrs: foodDropAttrs("log", group.id, "end"),
    variant: "food-add",
  });
  return rows;
}

const LOG_GROUP_LIST_ID = "log-group-options";

/**
 * The day's add row: a food on its own, or a new group. Separate controls rather
 * than one picker that guesses — a group has no name to type yet, and a food is
 * chosen by name from the table.
 *
 * The saved-group picker sits behind SAVED_GROUPS_ENABLED. With it off, every
 * group made here belongs to this day alone.
 */
function logAddRow(logId) {
  const id = escapeHtml(logId);
  return `<span class="ntable-add-row">
    ${SAVED_GROUPS_ENABLED ? `<input class="ntable-add-input" list="${LOG_GROUP_LIST_ID}" type="text"
      data-log="${id}" placeholder="+ Add meal…"
      autocomplete="off" aria-label="Add a saved meal to this log" />` : ""}
    <input class="ntable-add-input" list="${LOG_FOOD_LIST_ID}" type="text"
      data-log-food="${id}" placeholder="+ Add food…"
      autocomplete="off" aria-label="Add a food straight to this log" />
    <button class="ntable-add-btn" data-act="add-custom" data-id="${id}" type="button"
      title="A meal that lives in this log only">+ Meal</button>
  </span>`;
}

/** One shared option list for every add row on the tab. */
function logGroupDatalist() {
  const groups = [...(logsData.groups || [])].sort((a, b) => a.name.localeCompare(b.name));
  return `<datalist id="${LOG_GROUP_LIST_ID}">${groups
    .map((m) => `<option value="${escapeHtml(m.name)}"></option>`)
    .join("")}</datalist>`;
}

/**
 * Persist a day's list, then refresh the tab. `name` is the renamed one
 * when the row was being renamed too — one write covers both.
 */
async function saveLogItems(log, items, name = log.name) {
  const res = await fetch("/api/food-logs/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: log.id, name, notes: log.notes || "", items }),
  });
  if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
  logsLoaded = false;
  await loadLogs();
}

// Which day the table is showing. Remembered between visits — it's the
// day you're working on, not a transient filter.
let logsSelectedId = null;
try { logsSelectedId = localStorage.getItem("dash-logs-selected"); } catch {}

/** The chosen day, falling back to the first when it's gone or unset. */
export function currentLogId(sorted) {
  if (logsSelectedId && sorted.some((m) => m.id === logsSelectedId)) return logsSelectedId;
  return sorted[0]?.id || null;
}

/**
 * Which day the table is showing, chosen from the day's own row. The row is that
 * day's totals line, so its name cell is where the day is already being read —
 * switching from there beats a control above the table that repeats the name
 * sitting right under it. A native `<select>` for the same reason the copy
 * picker uses one: the table's wrapper clips anything absolutely positioned
 * inside it, and the browser draws this popup as chrome outside that box.
 */
function logRowPicker(sorted, selectedId) {
  return `<select class="ntable-log-select" aria-label="Log to show">
    ${sorted
      .map((m) => `<option value="${escapeHtml(m.id)}"${m.id === selectedId ? " selected" : ""}>${escapeHtml(m.name)}</option>`)
      .join("")}
  </select>`;
}

/**
 * What expand/collapse-all acts on. In the table that's the groups of the day on
 * screen — the day row has no caret of its own, so its groups are the only
 * thing left to open. The cards view still stacks every day, so there it
 * stays the days themselves.
 */
function logsExpandAllTarget() {
  if (!logsView.isTable()) return { records: logsData.logs, expanded: logsExpanded };
  const sorted = [...logsData.logs].sort((a, b) => a.name.localeCompare(b.name));
  const log = sorted.find((m) => m.id === currentLogId(sorted));
  const items = log ? logEdits.get(log.id) || log.items || [] : [];
  return {
    // A food on its own has nothing under it, so it isn't one of the rows
    // "expand all" is counting.
    records: items.flatMap((it, i) => (logItemKind(it) === "food" ? [] : [{ id: logGroupKey(log.id, i) }])),
    expanded: logGroupsExpanded,
  };
}

function renderLogs() {
  logsCountEl.textContent = String(logsData.logs.length);
  const expandAll = logsExpandAllTarget();
  syncExpandAllBtn(logsExpandAllBtn, expandAll.records, expandAll.expanded);
  // Every row the cog governs is part of the table's header, so it only has
  // something to act on in table view — and only once there's a table to put a
  // header on. Set ahead of the early returns below so deleting the last plan
  // takes it away.
  logsConfigEl.hidden = !logsView.isTable() || logsData.logs.length === 0;
  if (logsData.logs.length === 0) {
    // No longer conditional on having something to build from: a day can be
    // created from its name alone and filled in from the table afterwards.
    logsContentEl.innerHTML = `<div class="empty">Nothing logged yet. Use “New log” to name one — ${
      SAVED_GROUPS_ENABLED ? "meals" : "foods"
    } can go in now or later.</div>`;
    return;
  }
  const sorted = [...logsData.logs].sort((a, b) => a.name.localeCompare(b.name));
  if (!logsView.isTable()) {
    logsContentEl.innerHTML = sorted.map(renderLogCard).join("");
    return;
  }
  // One day at a time, chosen from the picker in its own row — several days
  // stacked in one grid read as one long list of groups with no clear owner.
  // Nested one level deeper than the Groups tab: totals for the day, then one
  // row per group at its quantity, then — opening a group — its foods, then a
  // picker row for adding another group. Edits stage in `logEdits` and only hit
  // the server on Save, so the rows render from the pending list whenever one
  // exists. The targets ride pinned under the headers as the yardstick.
  const cols = tableColsFromNames(logsData.nutrientCols);
  // The day's own totals get judged against the daily floor and ceiling from
  // raw.csv — short of one or past the other is coloured in the row itself,
  // unless the cog has the colours off. Only the day's row either way: a group
  // is a part of a day, so reading a part of it against a whole day's bounds
  // would flag nearly every one of them.
  const dayBounds = logsConfig.logColors && (logsData.targetsMin || logsData.targetsMax)
    ? { min: logsData.targetsMin?.values, max: logsData.targetsMax?.values }
    : null;
  const rows = [];
  for (const m of sorted.filter((x) => x.id === currentLogId(sorted))) {
    const pending = logEdits.get(m.id);
    const items = pending || m.items || [];
    const staged = logHasPendingFoods(items);
    // One state for the whole day: Edit, a staged change anywhere beneath it,
    // or something just added to it — any of the three opens the same mode, and
    // every control on every row answers to it. Adding a food or a group is an
    // edit like any other, so it brings out the name boxes too rather than
    // leaving you to click Edit for the half of the mode it didn't open.
    const editing = Boolean(pending) || logNameEdits.has(m.id) || staged;
    rows.push({
      // Not a disclosure. The table shows one day only, so a caret here would
      // have nothing to reveal — the row is the totals line for the groups
      // listed under it, which are always listed. Instead the name cell is the
      // picker for which day that is, and editing turns it into a box, the same
      // as a group's row does.
      name: m.name,
      nameHtml: editing
        ? nameEditor({
            // Nothing staged yet means the name is untouched — the box opens on
            // what's saved, and only typing in it stages a rename.
            name: logNameEdits.get(m.id) ?? m.name,
            data: `data-id="${escapeHtml(m.id)}"`,
            aria: "Log name",
          })
        : logRowPicker(sorted, m.id),
      values: pending || staged ? logItemsTotals(cols, items) : m.totals,
      bounds: dayBounds,
      // The day's Save/Cancel covers everything staged beneath it, foods in its
      // groups included — so staged foods bring it out too, and Cancel here puts
      // the whole day back the way it was.
      actions: editing
        ? editRowActions(m.id)
        : rowActions(m.id, iconAction("duplicate", "copy", `Duplicate ${m.name}`, `data-id="${escapeHtml(m.id)}"`)),
      // A group dragged onto the day's own row goes to the top of it.
      attrs: logGroupDropAttrs(m.id, "start"),
      variant: "parent",
    });
    items.forEach((it, i) => {
      // A food put straight in the day has no foods of its own to open into, so
      // it's a row and nothing more.
      if (logItemKind(it) === "food") {
        rows.push(logFoodItemRow(cols, m.id, it, i, editing));
        return;
      }
      const group = it.custom ? customGroupOf(it) : logGroupById(it.group);
      const groupOpen = logGroupOpen(m.id, i, group);
      rows.push({
        nameHtml: logChildControls(m.id, it, i, editing),
        // No "unsaved" caption: the Save/Cancel pair appears in this row's own
        // actions the moment there's something to save, which says it already.
        values: scaledValues(cols, group ? logGroupTotals(cols, group) : null, it.qty),
        // Save/Cancel for this group's staged foods, and Remove — which drops
        // the group from the day rather than changing the group itself.
        actions: logGroupActions(m.id, i, group, it.custom ? "custom group" : it.group),
        // Both roles at once: this group's place in the day, and a landing spot
        // for a food dragged in — which goes to the top of the group, where the
        // line lands.
        attrs: logGroupRowAttrs(m.id, i, group, groupOpen),
        variant: "child",
      });
      // Third level: open a group and its foods sit under it, each scaled to
      // what this day actually contains.
      if (!group || !groupOpen) return;
      rows.push(...logGrandchildRows(cols, group, it.qty, editing));
    });
    rows.push({
      nameHtml: logAddRow(m.id),
      values: null,
      actions: "",
      attrs: logGroupDropAttrs(m.id, "end"),
      variant: "add",
    });
  }
  // The same three-row band the Food tab pins, off the same raw.csv rows and
  // unpinned a row at a time from this tab's own cog — max, target, min, high to
  // low, so the three read as one descending range. No "target" caption on any
  // of them: they're named Daily Nutrition Target and friends, and they're the
  // only coloured band under the header. The min and max are the pair the day
  // row above is flagged against, so showing them makes those yellows and
  // oranges readable rather than just present.
  const pinned = [
    logsConfig.max ? ["target-max", logsData.targetsMax] : null,
    logsConfig.target ? ["target", logsData.targets] : null,
    logsConfig.min ? ["target-min", logsData.targetsMin] : null,
  ]
    .filter((entry) => entry?.[1])
    .map(([variant, row]) => ({ name: row.name, values: row.values, variant }));
  logsContentEl.innerHTML =
    (SAVED_GROUPS_ENABLED ? logGroupDatalist() : "") + logFoodDatalist() +
    renderNutrientTable(cols, rows, { pinned, stickyParents: true });
  syncPinnedTableRows(logsContentEl);
}

const logsView = createViewToggle(
  document.getElementById("logs-view"),
  "dash-logs-view",
  () => renderLogs(),
);

const logsExpandAllBtn = document.getElementById("logs-expand-all");
logsExpandAllBtn?.addEventListener("click", () => {
  const { records, expanded } = logsExpandAllTarget();
  toggleExpandAll(records, expanded, renderLogs);
});

// A group added twice is listed twice — the same group at two points in the day.
logsContentEl?.addEventListener("change", (e) => {
  // Switching days from the day row's own name cell. Anything staged stays
  // staged against the day it was staged on — selectLog only changes which one
  // is on screen — so a half-finished edit survives a look at another day.
  const logSel = e.target.closest(".ntable-log-select");
  if (logSel) {
    selectLog(logSel.value);
    return;
  }
  // A group being copied into a day — another one, or the one it's already in.
  // Staged rather than written: everything else on this tab waits for a Save,
  // and the picker follows the copy across so it can be looked at first.
  const copySel = e.target.closest(".ntable-copy-select");
  if (copySel) {
    const from = copySel.dataset.id;
    const to = copySel.value;
    const entry = logDayItems(from)[Number(copySel.dataset.i)];
    logCopyFrom = null;
    if (!to || !entry) {
      renderLogsKeepingScroll();
      return;
    }
    stageLogItems(to, (items) => { items.push(copyLogEntry(entry)); });
    // Copied into the day already on screen: nothing to switch to, and the row
    // it came from should stay where it is rather than the table jumping.
    if (to === from) renderLogsKeepingScroll();
    else selectLog(to);
    return;
  }
  // Amount edits on a third-level food row. They address the group, so they run
  // ahead of the day-level inputs below.
  const qtyInput = e.target.closest(".ntable-qty-input");
  if (qtyInput) {
    const qty = typedQty(logFoodByName(qtyInput.dataset.item), qtyInput.value);
    // Either way the row is addressed by position (data-i); what differs is
    // whose list it counts in — a group's foods, or the day's own entries.
    if (qtyInput.dataset.group) {
      editLogGroupFoods(qtyInput.dataset.group, (items) => {
        const it = items[Number(qtyInput.dataset.i)];
        if (it) it.qty = qty;
      });
    } else {
      editLogItems(qtyInput.dataset.id, (items) => {
        const it = items[Number(qtyInput.dataset.i)];
        if (it) it.qty = qty;
      });
    }
    return;
  }
  const add = e.target.closest(".ntable-add-input");
  if (add) commitLogAddInput(add);
});

/** One of the day's add rows, committed. */
function commitLogAddInput(add) {
  if (!add.value.trim()) return;
  // A food dropped straight into the day rather than into one of its groups.
  if (add.dataset.logFood) {
    const food = logFoodByName(add.value.trim());
    const logId = add.dataset.logFood;
    add.value = "";
    if (!food) return;
    // Its own entry every time, the same as a group: the same food twice in a
    // day is two helpings of it, at two points in the day, not one bigger one.
    editLogItems(logId, (items) => {
      items.push({ food: food.name, qty: 1 });
    });
    return;
  }
  // Three kinds of picker share the class: a group into a day (data-log),
  // a food into the day itself (data-log-food, handled above), and a food into
  // one of its groups (data-group).
  if (add.dataset.group) {
    // Its own line every time, the same as adding one to the day: a food already
    // in the group can be listed again — two eggs at two points in the meal —
    // rather than folded into the row that's already there.
    const food = logFoodByName(add.value.trim());
    add.value = "";
    if (!food) return;
    editLogGroupFoods(add.dataset.group, (items) => {
      items.push({ item: food.name, qty: 1 });
    });
    return;
  }
  // Only commit on an exact group — a half-typed name shouldn't add anything.
  const group = logGroupByName(add.value);
  if (!group) {
    add.value = "";
    return;
  }
  add.value = "";
  // Block body on purpose: `push` returns a length, and editLogItems takes a
  // returned value as the new list.
  editLogItems(add.dataset.log, (items) => {
    items.push({ group: group.id, qty: 1 });
    // Its day is open, so the new group opens with it.
    logGroupsExpanded.add(logGroupKey(add.dataset.log, items.length - 1));
  });
}

// Names are staged as they're typed and never repaint: the rows' numbers don't
// depend on them, and a re-render would take the caret out of the box — or
// replace the Save button between the blur and the click landing on it. Two
// kinds share the box: the day's own name (data-id) and an ad-hoc group's
// (data-log + data-i).
logsContentEl?.addEventListener("input", (e) => {
  // A food or group taken from the datalist popup goes in as soon as it's
  // picked — see isDatalistPick.
  const add = e.target.closest(".ntable-add-input");
  if (add) {
    if (isDatalistPick(e)) commitLogAddInput(add);
    return;
  }
  const nameInput = e.target.closest(".ntable-name-input");
  if (!nameInput) return;
  if (nameInput.dataset.id) {
    logNameEdits.set(nameInput.dataset.id, nameInput.value);
    return;
  }
  stageLogItems(nameInput.dataset.log, (items) => {
    const it = items[Number(nameInput.dataset.i)];
    if (it) it.name = nameInput.value;
  });
  // Renaming a group that was already saved is the day's first unsaved change,
  // so its Save/Cancel has to appear — but only that cell, or the box being
  // typed in would be rebuilt underneath the caret.
  syncLogRowActions(nameInput.dataset.log);
});

/** Swap the day row's actions for Save/Cancel once it has something to save. */
function syncLogRowActions(logId) {
  if (!logEdits.has(logId) && !logNameEdits.has(logId)) return;
  const cell = logsContentEl?.querySelector(".ntable-row-parent .ntable-actions");
  if (cell) cell.innerHTML = editRowActions(logId);
}

// Enter commits, Escape drops the day's staged edits — the two things the
// keyboard should do in a box with Save and Cancel beside it.
logsContentEl?.addEventListener("keydown", (e) => {
  const nameInput = e.target.closest(".ntable-name-input");
  if (!nameInput || (e.key !== "Enter" && e.key !== "Escape")) return;
  e.preventDefault();
  const act = e.key === "Enter" ? "save-edits" : "cancel-edits";
  logsContentEl.querySelector(`.ntable-row-parent [data-act="${act}"]`)?.click();
});

/**
 * The third level's own controls. They address a group rather than a day —
 * the food belongs to the group — so they're handled before the log lookup and
 * carry `data-group` instead of `data-id`.
 */
async function handleLogFoodAction(actBtn) {
  const group = logGroupById(actBtn.dataset.group);
  if (!group) return;
  const act = actBtn.dataset.act;
  // The row's place in the group's list. By name this would take the first of
  // two lines holding the same food, whichever of them was clicked.
  const i = Number(actBtn.dataset.i);
  // Staged edits — nothing reaches the server until Save.
  if (act === "food-qty-inc" || act === "food-qty-dec") {
    const dir = act === "food-qty-inc" ? 1 : -1;
    const food = logFoodByName(actBtn.dataset.item);
    editLogGroupFoods(group.id, (items) => {
      const it = items[i];
      if (it) it.qty = steppedQty(food, it.qty, dir);
    });
    return;
  }
  if (act === "remove-group-food") {
    editLogGroupFoods(group.id, (items) => items.filter((_, n) => n !== i));
    return;
  }
  if (act === "cancel-group-foods") {
    logFoodEdits.delete(group.id);
    renderLogsKeepingScroll();
    return;
  }
  if (act === "save-group-foods") {
    const items = logFoodEdits.get(group.id);
    // The button only exists while something is staged, so this is belt and
    // braces — a second click on one already saving.
    if (!items) return;
    setBtnBusy(actBtn, "Saving…");
    logFoodEdits.delete(group.id);
    try {
      // Writes the group itself, then reloads the groups and — through
      // invalidateNutritionBelow — this tab, so every day using it repaints.
      await saveGroupItems(group, items);
    } catch (err) {
      logFoodEdits.set(group.id, items); // put the edits back so they aren't lost
      renderLogsKeepingScroll();
      console.error(err);
    }
  }
}

logsContentEl?.addEventListener("click", async (e) => {
  const actBtn = e.target.closest("[data-act]");
  if (actBtn) {
    if (actBtn.dataset.group) {
      await handleLogFoodAction(actBtn);
      return;
    }
    const log = logsData.logs.find((m) => m.id === actBtn.dataset.id);
    if (!log) return;
    const act = actBtn.dataset.act;
    // No "toggle-rows" here: the table's day row isn't a disclosure, and
    // the cards view opens its own through .group-card-head at the foot of this
    // handler.
    if (act === "toggle-group-rows") {
      const key = logGroupKey(log.id, Number(actBtn.dataset.i));
      if (logGroupsExpanded.has(key)) logGroupsExpanded.delete(key);
      else logGroupsExpanded.add(key);
      renderLogsKeepingScroll();
      return;
    }
    // A group made up on the spot: it belongs to this day only, so it starts
    // empty and open, with the caret in its name box ready to be told what it is.
    if (act === "add-custom") {
      // Adding to the day opens its edit mode by itself now, so the name box
      // this focuses into is already there by the time the repaint lands.
      let at = -1;
      editLogItems(log.id, (items) => {
        at = items.length;
        items.push({ custom: newCustomGroupId(), name: "", items: [], qty: 1 });
        logGroupsExpanded.add(logGroupKey(log.id, at));
      });
      logsContentEl.querySelector(`.ntable-name-input[data-i="${at}"]`)?.focus();
      return;
    }
    // Copying this group into another day. The picker takes over the row's name
    // cell until a day is chosen or the row's Cancel backs out.
    if (act === "copy-group") {
      logCopyFrom = { logId: log.id, i: Number(actBtn.dataset.i) };
      renderLogsKeepingScroll();
      logsContentEl.querySelector(".ntable-copy-select")?.focus();
      return;
    }
    if (act === "cancel-copy-group") {
      logCopyFrom = null;
      renderLogsKeepingScroll();
      return;
    }
    // A day of its own with the same list — the groups by reference, since
    // they're shared, and the ad-hoc ones copied outright with new ids.
    if (act === "duplicate") {
      setBtnBusy(actBtn, "Duplicating…");
      try {
        const res = await fetch("/api/food-logs/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: copyName(log.name, logsData.logs.map((m) => m.name)),
            notes: log.notes || "",
            items: (log.items || []).map(copyLogEntry),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        logsLoaded = false;
        await loadLogs();
        // Straight to the copy — it's the one you're about to change, and it's
        // otherwise indistinguishable from the original but for its name.
        if (data.log?.id) selectLog(data.log.id);
      } catch (err) {
        setBtnBusy(actBtn, "Duplicate failed", { failed: true });
        console.error(err);
      }
      return;
    }
    // The stepper on a food sitting in the day's own list — the same edit a
    // group's food gets, one level up.
    if (act === "item-qty-inc" || act === "item-qty-dec") {
      const dir = act === "item-qty-inc" ? 1 : -1;
      const food = logFoodByName(actBtn.dataset.item);
      editLogItems(log.id, (items) => {
        const it = items[Number(actBtn.dataset.i)];
        if (it) it.qty = steppedQty(food, it.qty, dir);
      });
      return;
    }
    // Staged edits — nothing reaches the server until Save.
    if (act === "remove-group") {
      // By position, not group id: the same group can be listed more than once.
      const i = Number(actBtn.dataset.i);
      shiftLogGroupExpanded(log.id, i);
      editLogItems(log.id, (items) => items.filter((_, n) => n !== i));
      return;
    }
    if (act === "cancel-edits") {
      // The day's Cancel is the whole day's: a group's foods are edited from
      // these rows, so leaving those staged would put the row back into Save the
      // moment it repainted, with no obvious way to be rid of it.
      for (const id of logStagedGroupIds(log)) logFoodEdits.delete(id);
      logEdits.delete(log.id);
      logNameEdits.delete(log.id);
      logCopyFrom = null;
      renderLogsKeepingScroll();
      return;
    }
    if (act === "save-edits") {
      const items = logEdits.get(log.id);
      const name = logNameEdits.get(log.id);
      // Each of these is a group of its own — shared with every day using it, so
      // written on its own rather than folded into the day's list.
      const foods = new Map(logStagedGroupIds(log).map((id) => [id, logFoodEdits.get(id)]));
      // The button only exists while something is staged — this catches a second
      // click on a Save already in flight.
      if (!items && name === undefined && foods.size === 0) return;
      setBtnBusy(actBtn, "Saving…");
      logEdits.delete(log.id);
      logNameEdits.delete(log.id);
      for (const id of foods.keys()) logFoodEdits.delete(id);
      try {
        // Groups first, then the day — whose reload reads the totals they just
        // changed. One reload for the lot; see postGroupItems.
        for (const [id, list] of foods) {
          const group = logsData.groups.find((g) => g.id === id);
          if (group) await postGroupItems(group, list);
        }
        // A name typed away to nothing isn't a rename — the server would reject
        // it, and the row has nowhere to say so, so the old name stands.
        await saveLogItems(log, items || log.items || [], name?.trim() || log.name);
        // saveLogItems has already refetched this tab; the two below it read the
        // same groups, so drop their caches and let them refetch on arrival —
        // invalidateNutritionBelow would refetch the logs a second time.
        if (foods.size) {
          invalidateGroups();
          compareDataRequested = false;
        }
      } catch (err) {
        // Put the edits back so they aren't lost.
        if (items) logEdits.set(log.id, items);
        if (name !== undefined) logNameEdits.set(log.id, name);
        for (const [id, list] of foods) logFoodEdits.set(id, list);
        renderLogsKeepingScroll();
        console.error(err);
      }
      return;
    }
    if (act === "edit") {
      // In the table the row is the editor — the name turns into a box, the
      // actions into Save/Cancel. The cards view has no such row, so there Edit
      // still opens the builder, which is also where the group list is composed.
      if (logsView.isTable()) {
        logNameEdits.set(log.id, log.name);
        renderLogsKeepingScroll();
        logsContentEl.querySelector(`.ntable-name-input[data-id="${CSS.escape(log.id)}"]`)?.focus();
        return;
      }
      openLogBuilder(log);
      logBuilderEl.scrollIntoView({ block: "nearest" });
    } else if (act === "delete") {
      const count = (log.items || []).length;
      if (!confirm(`Delete the log ${log.name}? It has ${count} ${count === 1 ? "entry" : "entries"} in it.`)) return;
      setBtnBusy(actBtn, "Deleting…");
      // Taken before the write: what comes back from a reload won't have it.
      const deleted = { id: log.id, name: log.name, notes: log.notes || "", items: log.items || [] };
      try {
        const res = await fetch("/api/food-logs/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: log.id }),
        });
        if (!res.ok) throw new Error((await res.json()).error || `HTTP ${res.status}`);
        setLogUndo(deleted);
        logsLoaded = false;
        await loadLogs();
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
  if (logsExpanded.has(id)) logsExpanded.delete(id);
  else logsExpanded.add(id);
  renderLogs();
});

export async function loadLogs() {
  if (logsLoaded) return;
  logsLoaded = true;
  // Rows are addressed by position, and a reload can renumber them — so an open
  // "copy to…" picker can't be pointing at the same group afterwards.
  logCopyFrom = null;
  try {
    const res = await fetch("/api/food-logs", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    logsData = await res.json();
    renderLogs();
  } catch (err) {
    logsLoaded = false;
    logsContentEl.innerHTML = `<div class="empty">Failed to load: ${escapeHtml(err.message)}</div>`;
  }
}

// The Food tab's compare row loads the logs on its own when they aren't in yet.
// One shot only: loadLogs() clears its own flag on failure, so retrying off
// the back of a failed render would spin.
let compareDataRequested = false;

/** Load the logs once for the Food tab's compare row, then call `onLoaded`. */
export function requestLogsForCompare(onLoaded) {
  if (logsLoaded || compareDataRequested) return;
  compareDataRequested = true;
  loadLogs().then(onLoaded);
}

/**
 * Something upstream changed: drop the logs cache so the tab refetches the next
 * time it loads, and let the compare row, which draws on the same data, refetch.
 */
export function invalidateLogs() {
  logsLoaded = false;
  compareDataRequested = false;
}

// ── Meal Log tab helper ──────────────────────────────
// The same panel as the Food tab's, over the days rather than the foods: review
// the day on screen against the daily target, edit it, or build a new one
// out of the table. A proposal is a whole day — costed by the server against the
// same CSV this tab renders — and goes in through the ordinary save.
let logAiProposals = [];
let logAiTargets = null;
// Set at the bottom of this block; openLogBuilder closes the panel through it.
let logAiPanel = null;

/** Calories/macros for a proposed day, beside the target row where there is one. */
function renderLogAiTotals(totals, previousTotals) {
  return GROUP_SUMMARY_COLS.map(([col, units]) => {
    const label = col.replace(/\s*\([^)]*\)$/, "");
    const now = totals[col] || 0;
    const before = previousTotals ? previousTotals[col] || 0 : null;
    const target = logAiTargets ? logAiTargets.values[col] : null;
    const moved = before !== null && Math.round(before * 10) !== Math.round(now * 10);
    return `<div class="nutrition-diff-cell">
      <span class="nutrition-diff-label">${escapeHtml(label)}</span>
      <span class="nutrition-diff-values">
        ${moved ? `<span class="nutrition-diff-from">${fmtNutrient(before)}</span><span class="nutrition-diff-arrow">→</span>` : ""}
        <span class="nutrition-diff-to">${fmtNutrient(now)}<span class="nutrition-cell-units">${units}</span></span>
      </span>
      ${target ? `<span class="nutrition-diff-target">of ${fmtNutrient(target)} target</span>` : ""}
    </div>`;
  }).join("");
}

/** The day itself — sections indented under their own line, as the tab shows them. */
function renderLogAiItems(resolved) {
  return resolved
    .map((r) => {
      const kids = (r.foods || [])
        .map((f) => `<li class="nutrition-plan-food">${fmtNutrient(f.qty)}× ${escapeHtml(f.item)}</li>`)
        .join("");
      return `<li class="nutrition-plan-item">
        <span class="nutrition-plan-name">${fmtNutrient(r.qty)}× ${escapeHtml(r.name)}</span>
        <span class="nutrition-plan-cal">${fmtNutrient(r.calories * (r.qty || 1))} cal</span>
        ${kids ? `<ul class="nutrition-plan-foods">${kids}</ul>` : ""}
      </li>`;
    })
    .join("");
}

const LOG_AI_CHANGE_LABEL = { added: "added", removed: "removed", qty: "amount" };

function renderLogAiProposal(p, i) {
  const changes = p.changes
    .map(
      (c) => `<li class="nutrition-plan-change" data-kind="${c.kind}">
        <span class="nutrition-plan-change-kind">${LOG_AI_CHANGE_LABEL[c.kind]}</span>
        ${escapeHtml(c.name)}${c.kind === "qty" ? ` ${fmtNutrient(c.from)}× → ${fmtNutrient(c.to)}×` : ""}
      </li>`,
    )
    .join("");

  return `<div class="nutrition-diff" data-index="${i}">
    <div class="nutrition-diff-head">
      <span class="nutrition-diff-name">${escapeHtml(p.name)}</span>
      <span class="nutrition-diff-badge${p.isNew ? " is-new" : ""}">${p.isNew ? "new log" : "replaces this log"}</span>
      <span class="nutrition-diff-count">${p.resolved.length} item${p.resolved.length === 1 ? "" : "s"}</span>
    </div>
    ${p.reason ? `<div class="nutrition-diff-reason">${escapeHtml(p.reason)}</div>` : ""}
    ${p.missingFoods.length ? `<div class="nutrition-review-dupe">Not in the food table, so left out and counted as nothing: ${escapeHtml(p.missingFoods.join(", "))}</div>` : ""}
    <ul class="nutrition-plan">${renderLogAiItems(p.resolved)}</ul>
    <div class="nutrition-diff-grid">${renderLogAiTotals(p.totals, p.previousTotals)}</div>
    ${changes ? `<ul class="nutrition-plan-changes">${changes}</ul>` : ""}
    <div class="nutrition-review-actions">
      <button class="nutrition-save-btn nutrition-plan-apply" type="button" data-index="${i}">${p.isNew ? "Create log" : "Replace log"}</button>
      <span class="nutrition-add-status" data-status="${i}"></span>
    </div>
  </div>`;
}

function renderLogAiResult(data) {
  const answer = data.answer || "";
  const body = answer
    ? window.marked
      ? window.marked.parse(answer)
      : `<pre>${escapeHtml(answer)}</pre>`
    : `<p class="muted">No answer came back.</p>`;
  const sources = Array.isArray(data.sources) ? data.sources : [];
  return `
    <div class="nutrition-ai-answer">${body}</div>
    ${sources.length ? `<div class="nutrition-review-sources">Sources: ${escapeHtml(sources.join(" · "))}</div>` : ""}
    ${logAiProposals.length ? `<div class="nutrition-ai-proposals">
      <h4 class="nutrition-ai-proposals-title">Proposed logs — nothing is saved until you apply</h4>
      ${logAiProposals.map(renderLogAiProposal).join("")}
    </div>` : ""}`;
}

async function applyLogAiProposal(index, resultEl) {
  const p = logAiProposals[index];
  if (!p) return;
  const card = resultEl.querySelector(`.nutrition-diff[data-index="${index}"]`);
  const btn = card?.querySelector(".nutrition-plan-apply");
  const statusEl = card?.querySelector(`[data-status="${index}"]`);
  if (btn) btn.disabled = true;
  if (statusEl) statusEl.textContent = "Saving…";
  try {
    const res = await fetch("/api/food-logs/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // No id means create; saveLog writes a day back under the id it's given.
      body: JSON.stringify({ id: p.id || undefined, name: p.name, notes: p.notes, items: p.items }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (statusEl) statusEl.textContent = `Saved ${data.log?.name || p.name}.`;
    if (btn) btn.textContent = "Applied";
    card?.classList.add("is-applied");
    clearAiPanelWhenAllApplied(logAiPanel, resultEl);
    logsLoaded = false;
    await loadLogs();
    // Land on what was just written — a new day is otherwise saved out of sight.
    if (data.log?.id) selectLog(data.log.id);
  } catch (err) {
    if (btn) btn.disabled = false;
    if (statusEl) statusEl.textContent = err.message;
  }
}

logAiPanel = createAiPanel({
  prefix: "log-ai",
  endpoint: "/api/food-logs/assist",
  busyText: "Working through the log — this can take a minute or two.",
  // Same rule as the builder's own toggle: opening this closes the draft below,
  // unsaved edits and all.
  onOpen: () => { if (!logBuilderEl.hidden) closeLogBuilder(); },
  // "This day" is whichever day the tab is showing.
  body: () => ({ logId: currentLogId([...logsData.logs].sort((a, b) => a.name.localeCompare(b.name))) || "" }),
  onData: (data) => {
    logAiProposals = Array.isArray(data?.templates) ? data.templates : [];
    logAiTargets = data?.targets || null;
  },
  render: renderLogAiResult,
  onApply: (e, resultEl) => {
    const btn = e.target.closest(".nutrition-plan-apply");
    if (btn) applyLogAiProposal(Number(btn.dataset.index), resultEl);
  },
});

/** A day's entries, pending edits first. */
export function logDayItems(logId) {
  return logEdits.get(logId) || logsData.logs.find((m) => m.id === logId)?.items || [];
}
