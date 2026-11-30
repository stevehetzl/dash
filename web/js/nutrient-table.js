// ── Nutrient tables ───────────────────────────────────
// What the Food, Groups and Meal Log tabs share: the cards/table view toggle,
// the wide nutrient table with its pinned rows, keeping the scroll position
// across a re-render, the row action buttons, and the settings cog. Moved out
// of app.js.
import { escapeHtml } from "./format.js";
import { NO_VALUE, fmtNutrient, splitMetricLabel } from "./nutrient-format.js";

// <main> is the page's scroll container.
const mainEl = document.querySelector("main");

// ── Cards / table view toggle ─────────────────────────
// The three nutrition tabs each render the same records two ways: as cards
// (scannable, expandable, editable) or as one wide spreadsheet row per record
// (comparable across every nutrient). The choice sticks per tab.
export function createViewToggle(el, storageKey, onChange) {
  // The nutrient grid is what these tabs are for, so table leads and cards are
  // the opt-in. A stored "cards" is a deliberate past choice — honour it.
  let view = "table";
  try { if (localStorage.getItem(storageKey) === "cards") view = "cards"; } catch {}

  function paint() {
    for (const b of el?.querySelectorAll(".view-toggle-btn") || []) {
      const active = b.dataset.view === view;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    }
  }

  el?.addEventListener("click", (e) => {
    const btn = e.target.closest(".view-toggle-btn");
    if (!btn || btn.dataset.view === view) return;
    view = btn.dataset.view;
    try { localStorage.setItem(storageKey, view); } catch {}
    paint();
    onChange(view);
  });

  paint();
  return { get: () => view, isTable: () => view === "table" };
}

/** Nutrient columns in the shape renderNutrientTable wants, from a header list. */
export function tableColsFromNames(names) {
  return names.map((raw) => {
    const { label, units } = splitMetricLabel(raw);
    return { key: raw, raw, label, units };
  });
}

/**
 * One row per record, one column per nutrient. The name column is sticky and
 * the rest scroll horizontally — there are ~45 nutrients, so the table has to
 * scroll inside its own wrapper rather than widening the page.
 *
 * Pinned rows ride in the header, stacking directly under the column labels so
 * they stay on screen as yardsticks while the body scrolls past.
 *
 * A row's cells come from `values`; a null `values` renders em-dashes (nothing
 * chosen yet). `nameHtml` replaces the name cell's text for rows that need a
 * control in it rather than a label.
 *
 * Lead columns come before the nutrients and hold text, not numbers — serving
 * size and its unit, which describe the row rather than measuring it. They're
 * kept out of `cols` on purpose: `cols` is what every totals routine sums over.
 *
 * `attrs` is spliced onto the `<tr>` itself — how a row says what it can be
 * dragged as and what can be dropped on it (see the food-drag section).
 *
 * @param {Array}  cols        [{ key, raw, label, units }]
 * @param {Array}  rows        [{ name, nameHtml, meta, values, cellsHtml, lead, actions, variant, attrs }]
 * @param {object} [opts]
 * @param {Array|object} [opts.pinned]         Row(s) of the same shape.
 * @param {boolean} [opts.stickyParents]       Hang each parent under the header.
 */
export const LEAD_COLS = [
  { key: "size", label: "Serving" },
  { key: "unit", label: "Unit" },
];

export function renderNutrientTable(cols, rows, { pinned = [], stickyParents = false } = {}) {
  const pinnedRows = (Array.isArray(pinned) ? pinned : [pinned]).filter(Boolean);
  const head =
    LEAD_COLS.map((c) => `<th scope="col" class="ntable-lead">${escapeHtml(c.label)}</th>`).join("") +
    cols
      .map((c) => `<th scope="col" title="${escapeHtml(c.raw)}">${escapeHtml(c.label)}${c.units ? `<span class="ntable-units">${escapeHtml(c.units)}</span>` : ""}</th>`)
      .join("");
  const hasActions = rows.some((r) => r.actions);

  const renderRow = (r, extraClass = "") => {
    const cls = [extraClass, r.variant ? `ntable-row-${r.variant}` : ""].filter(Boolean).join(" ");
    const cells =
      LEAD_COLS.map((c) => `<td class="ntable-lead">${r.leadHtml?.[c.key] ?? escapeHtml(r.lead?.[c.key] ?? "")}</td>`).join("") +
      // `cellsHtml` is for a row whose nutrient cells aren't readings — the
      // targets row while it's being edited puts a box in every one of them.
      (r.cellsHtml ?? renderNutrientCells(cols, r.values, r.bounds));
    // Actions lead the row, ahead of the name: both pin to the left edge, so the
    // controls are the first thing under the pointer at any scroll position.
    return `<tr${cls ? ` class="${cls}"` : ""}${r.attrs ? ` ${r.attrs}` : ""}>
      ${hasActions ? `<td class="ntable-actions">${r.actions || ""}</td>` : ""}
      <th scope="row" class="ntable-name">
        ${r.nameHtml || `<span class="ntable-name-text">${escapeHtml(r.name)}</span>`}
        ${r.meta ? `<span class="ntable-meta">${escapeHtml(r.meta)}</span>` : ""}
      </th>
      ${cells}
    </tr>`;
  };

  // Sticky parents hang under the header while their own rows scroll past. A
  // sticky table cell is confined to the table, not its row group, so the
  // outgoing parent doesn't get pushed off — the next one comes to rest on the
  // same line and, being later in the DOM at equal z-index with an opaque
  // background, covers it. The hand-off reads as a replacement either way.
  const body = rows
    .map((r) => renderRow(r, stickyParents && r.variant === "parent" ? "ntable-sticky-parent" : ""))
    .join("");

  // Room under the last row for the wrapper's horizontal scrollbar, which on a
  // Mac is drawn over the content rather than beside it and otherwise lands on
  // the last row's figures. A row rather than padding on the scroller: end-edge
  // padding inside a scroll container isn't honoured the same way everywhere,
  // and a row is part of the table's own height wherever it's read. Every cell
  // is present rather than one spanning the lot, so the column rules — and the
  // pinned columns' backgrounds — carry down to the bottom edge instead of the
  // grid stopping short of it.
  const spacer = `<tr class="ntable-spacer" aria-hidden="true">
    ${hasActions ? `<td class="ntable-actions"></td>` : ""}
    <th scope="row" class="ntable-name"></th>
    ${LEAD_COLS.map(() => `<td class="ntable-lead"></td>`).join("")}
    ${cols.map(() => "<td></td>").join("")}
  </tr>`;

  return `<div class="ntable-wrap"><table class="ntable">
    <thead>
      <tr>${hasActions ? `<th scope="col" class="ntable-actions">&nbsp;</th>` : ""}<th scope="col" class="ntable-name">Item</th>${head}</tr>
      ${pinnedRows.map((r) => renderRow(r, "ntable-pinned")).join("")}
    </thead>
    <tbody>${body}${spacer}</tbody>
  </table></div>`;
}

/**
 * The `<td>`s for one row — shared so a row can be refilled without a re-render.
 *
 * `bounds` is the daily min/max a row of totals is judged against: a figure
 * short of the floor or past the ceiling is flagged in the cell's own colour, so
 * a day's problems are visible without reading it against the pinned rows column
 * by column. A 0 in a bounds row means "not tracked" — the same reading the
 * targets row has always had — so it never flags anything. A blank cell in one
 * reads the same way and shows as a dash: no figure for that nutrient at all,
 * as against a figure that happens to be zero.
 */
export function renderNutrientCells(cols, values, bounds = null) {
  return cols
    .map((c) => {
      if (!values) return `<td class="is-zero">${NO_VALUE}</td>`;
      const raw = values[c.key];
      if (raw === null || raw === "") return `<td class="is-zero">${NO_VALUE}</td>`;
      const v = raw || 0;
      const min = bounds?.min?.[c.key] || 0;
      const max = bounds?.max?.[c.key] || 0;
      const flag = min > 0 && v < min ? " ntable-under-min" : max > 0 && v > max ? " ntable-over-max" : "";
      const cls = [v === 0 ? "is-zero" : "", flag.trim()].filter(Boolean).join(" ");
      return `<td${cls ? ` class="${cls}"` : ""}>${fmtNutrient(v)}</td>`;
    })
    .join("");
}

/**
 * Pinned rows stack under the column labels, so each one's sticky offset is the
 * sum of the rows above it — and the label row is two lines for nutrients with
 * units, one for the rest. Measure after paint rather than guessing constants.
 */
export function syncPinnedTableRows(container) {
  const wrap = container?.querySelector(".ntable-wrap");
  if (!wrap) return;
  const headRows = [...wrap.querySelectorAll("thead tr")];
  requestAnimationFrame(() => {
    fitTableToViewport(wrap);
    // The name column pins to the left *after* the actions column, whose width
    // is whatever its icons come to — one button on a nested row, two on a
    // parent. Measured, since it differs per table, and set ahead of the header
    // measurements below, which give up when the panel is hidden: a table with
    // no actions column at all must not keep the CSS fallback's inset.
    const actions = wrap.querySelector("thead .ntable-actions");
    const actionsW = actions ? actions.getBoundingClientRect().width : 0;
    if (!actions || actionsW > 0) wrap.style.setProperty("--ntable-actions-w", `${actionsW}px`);
    let top = 0;
    for (const tr of headRows) {
      const h = tr.getBoundingClientRect().height;
      // Zero means the panel was hidden when we measured — leave the CSS
      // fallbacks rather than stacking every row at the same offset.
      if (h <= 0) return;
      for (const cell of tr.children) cell.style.top = `${top}px`;
      top += h;
    }
    // Where the header ends is where a sticky section row has to come to rest.
    // A custom property rather than inline tops: a grouped table has a parent
    // row per group and ~46 cells in each.
    wrap.style.setProperty("--ntable-body-top", `${top}px`);
  });
}

/**
 * Cap the table at whatever room is left below it inside <main>, so the table
 * body is the only thing that scrolls and the page has nothing left over.
 * Measured rather than a `calc(100vh - …)` guess, since what sits above the
 * table differs per tab (search box, view toggle, warnings).
 */
const TABLE_VIEWPORT_GAP = 12;

export function fitTableToViewport(wrap) {
  // Clearing the cap below lets the table run to its full height and re-capping
  // shrinks it again. If <main> happens to be scrolled, that shrink leaves its
  // scrollTop past the new end and the browser clamps it — which is the page
  // twitching under you every time a stepper re-renders the table. Take the
  // position now and put it back once the sizing has settled.
  const mainScroll = mainEl.scrollTop;
  // The wrapper's own position goes the same way, and worse: uncapped it doesn't
  // scroll at all, so the browser doesn't clamp its scrollTop, it zeroes it.
  // That's the table snapping back to the first row a frame after a re-render —
  // restoreTableScroll puts it back, then the rAF'd sync lands here and undoes
  // it. Only the height is being remeasured; where you were reading is not.
  const wrapScroll = wrap.scrollTop;
  // Across too. Nothing here touches the width, but clearing the cap takes the
  // vertical scrollbar away and re-capping brings it back, and where that
  // scrollbar takes its room from the content rather than beside it, each
  // change moves the horizontal extent under the offset.
  const wrapScrollX = wrap.scrollLeft;
  // Clear last run's sizing first: both the wrapper's cap and the panel's pulled
  // margin would otherwise skew the measurements taken below.
  wrap.style.maxHeight = "";
  // Outermost box under <main> — the tab panel wrapping the table's card.
  let panel = wrap;
  while (panel.parentElement && panel.parentElement !== mainEl) panel = panel.parentElement;
  panel.style.marginBottom = "";

  // Offset within <main>'s scrollable content, so the measurement holds whether
  // or not the page happens to be scrolled when we take it.
  const top = wrap.getBoundingClientRect().top - mainEl.getBoundingClientRect().top + mainEl.scrollTop;
  // Everything between the table's bottom edge and the panel's — card padding
  // and border, mostly. The card has to keep enclosing the table, so that room
  // comes out of the table's budget rather than spilling past the card.
  let below = 0;
  for (let el = wrap; el !== panel; el = el.parentElement) {
    below += el.parentElement.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
  }
  const avail = mainEl.clientHeight - top - below - TABLE_VIEWPORT_GAP;
  if (avail <= 180) {
    mainEl.scrollTop = mainScroll;
    wrap.scrollTop = wrapScroll;
    wrap.scrollLeft = wrapScrollX;
    return;
  }
  wrap.style.maxHeight = `${Math.floor(avail)}px`;
  // <main> carries a tall bottom padding for the rest of the app; under a fitted
  // table that padding is nothing but leftover page scroll — the reason the
  // whole table used to drift up the screen — so pull it back to just the gap.
  // On the panel, not the wrapper: a negative margin inside the card would end
  // the card's box above its own content.
  const padBottom = parseFloat(getComputedStyle(mainEl).paddingBottom) || 0;
  panel.style.marginBottom = `${TABLE_VIEWPORT_GAP - padBottom}px`;
  mainEl.scrollTop = mainScroll;
  wrap.scrollTop = wrapScroll;
  wrap.scrollLeft = wrapScrollX;
}

/**
 * Put a rebuilt table back where it was. A re-render replaces the whole
 * wrapper, so the scroller starts at the top-left again.
 *
 * The vertical position needs the height cap back before it will take: without
 * one the wrapper doesn't scroll at all and any scrollTop is clamped straight to
 * zero. That cap normally lands a frame later, in the rAF syncPinnedTableRows
 * queues — so fit it here instead, in the same frame, and there's nothing to
 * see. Fitting is idempotent; the queued run just measures the same numbers.
 */
function restoreTableScroll(container, x, y) {
  const wrap = container?.querySelector(".ntable-wrap");
  if (!wrap) return;
  // Unconditionally, not just when there's a vertical offset to put back. The
  // fit is also what forces the layout the two assignments below are measured
  // against, and a freshly parsed wrapper has none: engines that don't flush
  // one for a scroll write see scrollWidth === clientWidth and clamp both
  // offsets to zero — the table landing back at its top-left corner.
  fitTableToViewport(wrap);
  wrap.scrollLeft = x;
  wrap.scrollTop = y;
}

/**
 * Re-render a table's panel and leave the reader where they were. Both scrollers
 * have to be read before the swap: the wrapper because it's replaced outright,
 * and <main> because the panel is momentarily empty in between, which clamps its
 * scrollTop to a page that isn't there any more.
 */
export function renderTableKeepingScroll(container, render) {
  const wrap = container?.querySelector(".ntable-wrap");
  const x = wrap?.scrollLeft || 0;
  const y = wrap?.scrollTop || 0;
  const main = mainEl.scrollTop;
  render();
  restoreTableScroll(container, x, y);
  mainEl.scrollTop = main;
  // render() queues a measure-and-fit of its own (syncPinnedTableRows), which
  // clears the height cap to remeasure and so hands the scroller back its
  // zeroes for a moment. It puts the offsets back itself, but only the ones it
  // can see — anything the assignments above didn't take on this engine is
  // gone by then. Land after it and set them once more; a second write costs
  // nothing where the first one held.
  requestAnimationFrame(() => {
    restoreTableScroll(container, x, y);
    mainEl.scrollTop = main;
  });
}

window.addEventListener("resize", () => {
  for (const wrap of document.querySelectorAll(".ntable-wrap")) {
    if (wrap.offsetParent) fitTableToViewport(wrap);
  }
});

/**
 * The column half of the nutrient tables' hover crosshair. The row half is pure
 * CSS (`tr:hover`, see styles.css); a column has no selector at all, so the
 * hovered cell's position is turned into one rule and rewritten as it moves.
 *
 * A rule rather than a class on each cell: a column is one cell per row and
 * these tables run to hundreds, so classing them would mean touching every one
 * of them on every crossing between two columns. Every row — header, pinned,
 * body, the closing spacer — is built from the same cell list, so a single
 * :nth-child lights the column top to bottom.
 *
 * Both borders of the column come from a border-right: its own, and the
 * previous column's — so the border rule spans two columns while the fill is
 * only ever the hovered one. `:not(:last-child)` leaves the rule the last
 * column drops against the wrapper's edge dropped (see .ntable tr >
 * *:last-child).
 *
 * The fill runs the column's whole height — nutrient label, the pinned
 * target/min/max rows, the body, and the spacer that closes the table. Four
 * selectors rather than one because the cells it has to beat are set at four
 * different strengths: the label row and the pinned rows each paint their own
 * --card (the pinned one more specifically), and the food-log group rows paint
 * --row-sunken from behind an id.
 */
const ntableHoverStyleEl = document.createElement("style");
document.head.appendChild(ntableHoverStyleEl);
let ntableHoverCol = 0;

function setNtableHoverColumn(n) {
  if (n === ntableHoverCol) return;
  ntableHoverCol = n;
  ntableHoverStyleEl.textContent = n
    ? `.ntable tr > :nth-child(${n}):not(:last-child),
       .ntable tr > :nth-child(${n - 1}):not(:last-child) { border-right-color: var(--grid-hover); }
       #tab-food-logs .ntable tbody tr > :nth-child(${n}),
       .ntable tbody tr > :nth-child(${n}),
       .ntable thead tr > :nth-child(${n}),
       .ntable thead .ntable-pinned > :nth-child(${n}) { background: var(--row-hover); }`
    : "";
}

// Delegated, so it survives the wholesale re-render every table edit does.
// mouseover fires on whatever is entered next, including the page outside the
// table — which is what clears the column.
document.addEventListener("mouseover", (e) => {
  const cell = e.target instanceof Element ? e.target.closest(".ntable td, .ntable th") : null;
  const row = cell?.parentElement;
  setNtableHoverColumn(row ? [...row.children].indexOf(cell) + 1 : 0);
});

// Icons rather than words in the actions column: three labels across every row
// cost more width than the column is worth, and these three actions are common
// enough to read as glyphs. The label lives on title/aria-label.
const svgIcon = (paths) =>
  `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const ROW_ICONS = {
  edit: svgIcon(`<path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>`),
  delete: svgIcon(`<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>`),
  save: svgIcon(`<polyline points="20 6 9 17 4 12"></polyline>`),
  cancel: svgIcon(`<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>`),
  // Two sheets, one behind the other — the same glyph for duplicating a day
  // and for copying a group into another one. They differ in what they act on,
  // not in what they do, and the row you're on says which.
  copy: svgIcon(`<rect x="9" y="9" width="12" height="12" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>`),
};

/** One icon button for the actions column. `data` addresses the row. */
export function iconAction(act, icon, label, data, extraClass = "") {
  return `<button class="ntable-icon-btn${extraClass ? ` ${extraClass}` : ""}" data-act="${act}" ${data}
      type="button" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${ROW_ICONS[icon]}</button>`;
}

/**
 * Delete/Edit for a table row. Same `data-act`/`data-id` contract the cards
 * use, so the existing delegated handlers on the content element pick these up
 * with no changes.
 *
 * Delete leads: the nested rows below a parent carry a Remove in that same first
 * position, so the trash sits in one column all the way down instead of jumping
 * a place at every level. `extra` is for actions only one table has.
 */
export function rowActions(id, extra = "") {
  const data = `data-id="${escapeHtml(id)}"`;
  return iconAction("delete", "delete", "Delete", data, "ntable-icon-danger") +
    extra +
    iconAction("edit", "edit", "Edit", data);
}

/**
 * A button mid-action, in whichever form it takes: the cards' Delete says so in
 * words, while the table's icon keeps its glyph — swapping in text there would
 * jump the column's width mid-click — and carries the state on its label.
 */
export function setBtnBusy(btn, label, { failed = false } = {}) {
  btn.disabled = !failed;
  if (!btn.classList.contains("ntable-icon-btn")) {
    btn.textContent = label;
    return;
  }
  btn.classList.toggle("is-busy", !failed);
  btn.classList.toggle("is-failed", failed);
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

/**
 * The disclosure caret, drawn rather than typed: `▸` sits off-centre in its em
 * box, so rotating the glyph to point down moved it as well as turned it. A
 * path centred on the viewBox rotates about the mark itself and stays put.
 */
export const CARET_ICON = `<svg class="ntable-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
  ><polyline points="9 5 15 12 9 19"></polyline></svg>`;

/**
 * A parent row's name as a disclosure control. Nested rows start collapsed —
 * a dozen groups' worth of foods expanded at once buries the totals you came to
 * compare.
 */
export function disclosureName(id, name, open) {
  return `<button class="ntable-disclosure" data-act="toggle-rows" data-id="${escapeHtml(id)}"
      type="button" aria-expanded="${open}">
      ${CARET_ICON}
      <span class="ntable-name-text">${escapeHtml(name)}</span>
    </button>`;
}

/**
 * The same name cell with the name in a box instead — what a row looks like
 * while it's being renamed, and how an ad-hoc group is named in the first place.
 * The caret keeps its place beside the box rather than taking the whole cell, so
 * a row can still be opened while its name is being typed; `caret` is left out
 * for rows that have nothing to open.
 *
 * `data` addresses the input for the tab's own handlers.
 */
export function nameEditor({ name, data, placeholder = "", aria, caret = null }) {
  const disclosure = caret
    ? `<button class="ntable-disclosure ntable-disclosure-caret${caret.child ? " ntable-disclosure-child" : ""}"
        data-act="${caret.act}" ${caret.data} type="button" aria-expanded="${caret.open}"
        aria-label="Show foods">${CARET_ICON}</button>`
    : "";
  return `<span class="ntable-name-edit">${disclosure}
    <input class="ntable-name-input" type="text" value="${escapeHtml(name)}" placeholder="${escapeHtml(placeholder)}"
      ${data} autocomplete="off" aria-label="${escapeHtml(aria)}" />
  </span>`;
}

/** Save/Cancel for a row being edited, in place of its usual actions. */
export function editRowActions(id, extraData = "") {
  const data = `data-id="${escapeHtml(id)}" ${extraData}`.trim();
  return iconAction("save-edits", "save", "Save", data, "ntable-icon-go") +
    iconAction("cancel-edits", "cancel", "Cancel", data);
}

/** Keep the toolbar's expand/collapse-all button in step with what's open. */
export function syncExpandAllBtn(btn, records, expanded) {
  if (!btn) return;
  btn.hidden = records.length === 0;
  btn.textContent = records.every((r) => expanded.has(r.id)) ? "Collapse all" : "Expand all";
}

/**
 * Open everything, or — when everything already is — close it. Only the records
 * it was handed: the Meal Log tab's set is keyed across every day, and
 * clearing it wholesale would close the days that aren't even on screen.
 */
export function toggleExpandAll(records, expanded, rerender) {
  const allOpen = records.every((r) => expanded.has(r.id));
  for (const r of records) {
    if (allOpen) expanded.delete(r.id);
    else expanded.add(r.id);
  }
  rerender();
}

// ── The settings cog ──────────────────────────────────
// Both nutrient tables are several pinned rows deep before a single row of
// their own content shows — the daily max, target and min, and on the Food tab
// the compare row too. Whether each is worth the height depends on what you're
// doing in the table, so every one of them is a checkbox rather than a fixture,
// and `logColors` decides whether the row read against that band gets coloured
// for it. Five settings is more than a row of toggle buttons can carry on a
// phone, hence one cog opening a menu.
//
// One of these per table, each with its own stored settings. They pin the same
// rows off the same raw.csv, but they're looked at for different reasons — the
// Food tab to place a food in the range, the Logs tab to judge a logged day —
// and a shared setting made every visit to one a fight with the other.
//
// Defaults are everything on, which is how both tables read before the cog.
export function createTableConfig({ el, btn, menu, storageKey, defaults, onChange }) {
  const state = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    // Key by key rather than wholesale: a setting added later isn't in an older
    // saved object, and taking that object as-is would leave it undefined.
    for (const k of Object.keys(defaults)) {
      if (typeof saved[k] === "boolean") state[k] = saved[k];
    }
  } catch {}
  if (!el || !btn || !menu) return state;

  const inputs = [...menu.querySelectorAll("input[data-cfg]")];
  const setOpen = (open) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };
  const paint = () => {
    for (const input of inputs) {
      input.checked = state[input.dataset.cfg];
      // Colouring a row that isn't pinned is a setting with nothing to act on,
      // so where the row itself can be hidden the colours grey out with it.
      if (input.dataset.cfg === "logColors" && "log" in state) input.disabled = !state.log;
    }
  };

  btn.addEventListener("click", (e) => {
    // Kept off the click-away listener below, which would otherwise close the
    // menu this click just opened.
    e.stopPropagation();
    setOpen(menu.hidden);
  });

  menu.addEventListener("change", (e) => {
    const input = e.target.closest("input[data-cfg]");
    if (!input) return;
    state[input.dataset.cfg] = input.checked;
    try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
    paint();
    // Stays open: these are settings people flip two or three of at a time, and
    // a menu that shut on every one would have to be reopened between them.
    onChange();
  });

  // Click-away and Escape, the two ways out of an open menu. Clicks inside are
  // left alone so a label still toggles its box.
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !e.target.closest(`#${el.id}`)) setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || menu.hidden) return;
    setOpen(false);
    btn.focus();
  });

  paint();
  return state;
}
