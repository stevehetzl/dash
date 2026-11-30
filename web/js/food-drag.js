// Dragging food and group rows on the Groups and Meal Log tabs. Moved out of
// app.js, which imports this module for its listeners alone.
import { editGroupItems, groupEdits, groupsContentEl, groupsData } from "./food-groups.js";
import {
  currentLogId, editLogGroupFoods, editLogItems, insertLogGroupExpanded, logDayItems, logFoodEdits, logGroupById,
  logIdOfDayOwner, logNameEdits, logsContentEl, logsData, reindexLogGroupExpanded, shiftLogGroupExpanded,
} from "./meal-log.js";

// ── Dragging rows ─────────────────────────────────────
// Order is data here — groups.json and food-logs.json both keep their lists in the
// order they're given — so the rows carry a grip. Two things can be dragged,
// told apart by the grip's own `data-kind`:
//
//   "food" — a food row, up and down inside its group or onto another group to
//     move it there. Both tabs have these: the Groups tab drags between the
//     groups of the tab ("group" scope), the Meal Log tab between the groups of a
//     day ("log" scope). Either way the food belongs to a *group*, so the edit
//     stages against that group and saves through its own Save button.
//   "group" — a group row on the Meal Log tab, reordering the day it's in.
//     Addressed by position, since the same group can be listed twice.
//
// A group row is both at once — a source for one kind and a target for the
// other — so the two use separate attribute prefixes: data-drag/data-drop for
// foods, data-mdrag/data-mdrop for groups. No drop touches the server.
//
// Pointer events rather than HTML5 drag-and-drop: the latter never fires on
// touch, and the dashboard gets used from the phone as well as the Mac.

/** How each scope reads and stages a group's food list. */
function foodDragApi(scope) {
  if (scope === "log") {
    return {
      // The day's own foods answer here too, as the list they look like from a
      // drag's point of view — see logDayFoods.
      items: (owner) =>
        logIdOfDayOwner(owner)
          ? logDayFoods(logIdOfDayOwner(owner))
          : logFoodEdits.get(owner) || logGroupById(owner)?.items || [],
      edit: editLogGroupFoods,
    };
  }
  return {
    items: (owner) => groupEdits.get(owner) || groupsData.groups.find((m) => m.id === owner)?.items || [],
    edit: editGroupItems,
  };
}

const FOOD_DRAG_THRESHOLD = 4; // px of travel before a press counts as a drag
const DRAG_SCROLL_EDGE = 44; // how close to the wrapper's edge starts autoscroll
const DRAG_SCROLL_STEP = 10; // px per frame while there

// The drag in flight, or null. Held in one place so the move/up/cancel handlers
// on `document` — the drag has to survive the pointer leaving the row — can all
// see it.
let foodDrag = null;
let dragScrollDelta = 0;
let dragScrollRaf = 0;

function startFoodDrag(e) {
  if (e.button > 0) return;
  const handle = e.target.closest?.(".ntable-drag-handle");
  const kind = handle?.dataset.kind === "group" ? "group" : "food";
  const row = handle?.closest(kind === "group" ? "tr[data-mdrag-owner]" : "tr[data-drag-owner]");
  const wrap = row?.closest(".ntable-wrap");
  if (!wrap) return;
  // Otherwise the press selects the row's text on the way past.
  e.preventDefault();
  foodDrag = {
    kind,
    scope: row.dataset.dragScope,
    owner: kind === "group" ? row.dataset.mdragOwner : row.dataset.dragOwner,
    // The name is what the drag shows and what the food is looked up by; where
    // the row *is* is the index below, since the same food can be listed twice.
    item: row.dataset.dragItem,
    // Its place in the list its owner holds: a group in the day, a food in the
    // group it sits in — or in the day itself when it's loose there.
    index: Number(kind === "group" ? row.dataset.mdragIndex : row.dataset.dragIndex),
    handle, row, wrap,
    pointerId: e.pointerId,
    startY: e.clientY,
    x: e.clientX,
    y: e.clientY,
    moved: false,
    target: null,
  };
  handle.setPointerCapture?.(e.pointerId);
}

function moveFoodDrag(e) {
  if (!foodDrag || e.pointerId !== foodDrag.pointerId) return;
  foodDrag.x = e.clientX;
  foodDrag.y = e.clientY;
  if (!foodDrag.moved) {
    // A press that never travels is a click on the grip, not a drag.
    if (Math.abs(e.clientY - foodDrag.startY) < FOOD_DRAG_THRESHOLD) return;
    foodDrag.moved = true;
    foodDrag.row.classList.add("is-dragging");
    document.body.classList.add("is-row-dragging");
  }
  e.preventDefault();
  aimFoodDrag();
  autoScrollFoodDrag();
}

/** Re-read what's under the pointer and move the drop line to it. */
function aimFoodDrag() {
  foodDrag.target = foodDropTargetAt(foodDrag.x, foodDrag.y);
  showDropLine(foodDrag.target);
}

/**
 * The row under the pointer, as somewhere to drop — which half of it decides
 * whether the dragged row lands above or below. A null means this isn't a drop:
 * no line is drawn, and letting go there changes nothing.
 */
function foodDropTargetAt(x, y) {
  const sel = foodDrag.kind === "group" ? "tr[data-mdrop-owner]" : "tr[data-drop-owner]";
  const row = document.elementFromPoint(x, y)?.closest?.(sel);
  if (!row || !foodDrag.wrap.contains(row)) return null;
  if (foodDrag.kind === "group") return groupDropTarget(row, y);
  if (row.dataset.dropScope !== foodDrag.scope) return null;
  // A group row answers for two lists at once — see logDayEdgeTarget — so which
  // one this drop belongs to has to be settled before the rules below, which all
  // turn on where the food is going.
  const dayEdge = logDayEdgeTarget(row, y);
  const owner = dayEdge ? dayEdge.owner : row.dataset.dropOwner;
  // A saved group has to keep at least one food — the server rejects an empty
  // one — so its last food can be reordered but not dragged out of it. The day
  // is under no such rule, and neither is an ad-hoc group.
  const leaving = owner !== foodDrag.owner && !logIdOfDayOwner(foodDrag.owner);
  if (leaving && !logGroupById(foodDrag.owner)?.custom &&
      foodDragApi(foodDrag.scope).items(foodDrag.owner).length < 2) return null;
  if (dayEdge) return dayEdge;
  const rect = row.getBoundingClientRect();
  // Every row that holds a food says where it sits in its owner's list — that's
  // what a drop is measured against. Null on the rows that stand for the ends of
  // a list: a group's own row and its add row.
  const index = row.dataset.dropIndex === undefined ? null : Number(row.dataset.dropIndex);
  if (row.dataset.dropItem) {
    const after = y > rect.top + rect.height / 2;
    return { owner, item: row.dataset.dropItem, index, after, edge: after ? rect.bottom : rect.top };
  }
  // A group row takes the food at the top of its list, its add row at the
  // bottom — each right where the line comes to rest.
  const end = row.dataset.dropPos === "end";
  return { owner, item: null, index, end, edge: end ? rect.top : rect.bottom };
}

/**
 * Same idea one level up, for a group being moved around its day. Positions
 * rather than names, and the line has further to travel: a group owns the food
 * rows under it, so landing "after" one means after its whole block — which is
 * exactly where the next row that can take a group begins.
 */
function groupDropTarget(row, y) {
  const owner = row.dataset.mdropOwner;
  // Only ever one day on screen, so this is a guard rather than a case.
  if (owner !== foodDrag.owner) return null;
  const rect = row.getBoundingClientRect();
  if (row.dataset.mdropIndex === undefined) {
    const end = row.dataset.mdropPos === "end";
    return { owner, index: null, end, edge: end ? rect.top : rect.bottom };
  }
  const after = y > rect.top + rect.height / 2;
  return { owner, index: Number(row.dataset.mdropIndex), after, edge: after ? logRowBlockEnd(row) : rect.top };
}

/**
 * Where a row's block ends on screen. A group owns the food rows under it, so
 * landing "after" one means after the lot — which is exactly where the next row
 * that can take a group begins.
 */
function logRowBlockEnd(row) {
  let next = row.nextElementSibling;
  while (next && next.dataset.mdropOwner === undefined) next = next.nextElementSibling;
  return next ? next.getBoundingClientRect().top : row.getBoundingClientRect().bottom;
}

// How much of a group row's height, at each end, means the day rather than the
// group. Enough to aim at without swallowing the middle, which is the commoner
// drop of the two.
const LOG_DAY_EDGE = 0.3;

/**
 * A group row in a day takes a food two ways. Across its middle the food
 * goes *into* the group; along either edge it goes into the day beside it, at
 * the same level as the group itself.
 *
 * Without the edges the day's own level is only reachable from its first and
 * last rows, so a food could be dropped into a group but never put back out
 * between two of them — nor moved along a day it was already loose in, since
 * every row in between belongs to a group.
 *
 * Null when this isn't one of those rows, or when the pointer is in the middle.
 */
function logDayEdgeTarget(row, y) {
  if (!row.dataset.fdayOwner) return null;
  const rect = row.getBoundingClientRect();
  // Half the row either side leaves no middle at all — a closed group has no
  // inside to aim at, so anywhere on it means above or below, never in.
  const band = row.dataset.fdayOnly ? rect.height / 2 : rect.height * LOG_DAY_EDGE;
  if (y > rect.top + band && y < rect.bottom - band) return null;
  const after = y > rect.top + rect.height / 2;
  return {
    owner: row.dataset.fdayOwner,
    item: null,
    index: Number(row.dataset.fdayIndex),
    after,
    edge: after ? logRowBlockEnd(row) : rect.top,
  };
}

/** The line showing where the row would land, drawn inside the scroller. */
function showDropLine(target) {
  const wrap = foodDrag.wrap;
  let line = wrap.querySelector(".ntable-drop-line");
  if (!target) {
    line?.remove();
    return;
  }
  if (!line) {
    line = document.createElement("div");
    line.className = "ntable-drop-line";
    wrap.appendChild(line);
  }
  const rect = wrap.getBoundingClientRect();
  // Absolute inside the scroller, so it has to be placed in scrolled
  // coordinates; clientTop takes the wrapper's own border out.
  line.style.top = `${target.edge - rect.top - wrap.clientTop + wrap.scrollTop}px`;
  line.style.width = `${wrap.querySelector(".ntable")?.offsetWidth || wrap.scrollWidth}px`;
}

/**
 * A day's worth of rows is taller than the table, so dragging to the edge
 * scrolls it. Runs on its own frames rather than off pointermove — held still
 * at the edge, the pointer stops sending events but the scroll should continue.
 */
function autoScrollFoodDrag() {
  const rect = foodDrag.wrap.getBoundingClientRect();
  const near = (d) => Math.max(0, (DRAG_SCROLL_EDGE - d) / DRAG_SCROLL_EDGE);
  dragScrollDelta =
    Math.round(DRAG_SCROLL_STEP * (near(rect.bottom - foodDrag.y) - near(foodDrag.y - rect.top)));
  if (!dragScrollDelta || dragScrollRaf) return;
  const tick = () => {
    dragScrollRaf = 0;
    if (!foodDrag || !dragScrollDelta) return;
    foodDrag.wrap.scrollTop += dragScrollDelta;
    // The rows moved under a stationary pointer, so the target has to be retaken.
    aimFoodDrag();
    dragScrollRaf = requestAnimationFrame(tick);
  };
  dragScrollRaf = requestAnimationFrame(tick);
}

function endFoodDrag(commit) {
  if (!foodDrag) return;
  const drag = foodDrag;
  foodDrag = null;
  dragScrollDelta = 0;
  if (dragScrollRaf) cancelAnimationFrame(dragScrollRaf);
  dragScrollRaf = 0;
  try { drag.handle.releasePointerCapture?.(drag.pointerId); } catch {}
  drag.row.classList.remove("is-dragging");
  document.body.classList.remove("is-row-dragging");
  drag.wrap.querySelector(".ntable-drop-line")?.remove();
  if (!commit || !drag.moved || !drag.target) return;
  // Picked up and put back where it was: nothing has changed, so nothing is
  // staged and the day stays as it was. The row is already back in place — the
  // dragging class and the drop line came off above — so there's nothing to
  // repaint either.
  if (!foodDragMoves(drag, drag.target)) return;
  // Moving something is editing the day, so the day opens the whole way — name
  // in a box, serving controls back on every row. Applying the move on its own
  // only stages a change, which brings out Save/Cancel and nothing else.
  // A group drag is only ever a day's group — its row carries a drop scope but
  // no drag one, so the kind is what says where it came from.
  if (drag.kind === "group" || drag.scope === "log") openLogEditing();
  applyFoodDrag(drag, drag.target);
}

/** How long the list is that the dragged row was picked up out of. */
function foodDragListLength(drag) {
  if (drag.kind === "group") return logDayItems(drag.owner).length;
  const day = logIdOfDayOwner(drag.owner);
  if (day) return logDayItems(day).length;
  return foodDragApi(drag.scope).items(drag.owner).length;
}

/**
 * Whether the drop would actually move the row. Landing on the half of its own
 * neighbour that faces it — or on either half of itself — puts it back where it
 * started, which is no edit at all.
 *
 * Crossing into another list always is one, even if it lands at the same number.
 */
function foodDragMoves(drag, target) {
  if (drag.kind !== "group" && target.owner !== drag.owner) return true;
  if (!Number.isInteger(drag.index)) return true;
  // Counted in the list with the row already taken out of it — the same sum the
  // move itself does.
  const len = Math.max(0, foodDragListLength(drag) - 1);
  return groupDropIndex(drag.index, target, len) !== drag.index;
}

/** The day the table is showing, or null. */
function currentLog() {
  const sorted = [...logsData.logs].sort((a, b) => a.name.localeCompare(b.name));
  return logsData.logs.find((m) => m.id === currentLogId(sorted)) || null;
}

/** Put that day into edit mode, the same as its own Edit button does. */
function openLogEditing() {
  const log = currentLog();
  if (log && !logNameEdits.has(log.id)) logNameEdits.set(log.id, log.name);
}

/**
 * Where the dragged food belongs in `items`, which no longer contains it. By
 * the position the line came to rest at, not by the name of the row it landed
 * on — a group can list the same food twice, and by name both rows would answer
 * to the first one's place.
 *
 * A target with no index is one of the rows that stand for the ends of the list:
 * a group's own row (the top) or its add row (the bottom).
 */
function foodDropIndex(items, target) {
  if (target.index === null || target.index === undefined) return target.end ? items.length : 0;
  return Math.max(0, Math.min(target.index + (target.after ? 1 : 0), items.length));
}

/**
 * Where a moved group belongs, counted in the list it's already been taken out
 * of. The target's index still refers to the day as it was, so a row that sat
 * below the one being moved has since come up one place.
 */
function groupDropIndex(from, target, len) {
  if (target.index === null) return target.end ? len : 0;
  const i = target.index + (target.after ? 1 : 0);
  return Math.max(0, Math.min(i > from ? i - 1 : i, len));
}

/** The day's own foods, as the flat list a drag reads them as. */
function logDayFoods(logId) {
  return logDayItems(logId)
    .filter((it) => it.food)
    .map((it) => ({ item: it.food, qty: it.qty || 1 }));
}


/**
 * Where a food dropped on the day belongs in its list of entries. Foods land
 * between whatever is there — a group, another loose food — so the position
 * comes from the row the line came to rest on, not from the foods alone. Which
 * is the same sum a food landing inside a group gets; only the list differs.
 */
const logDayDropIndex = foodDropIndex;

/**
 * Add a food to a day's list at `at` — always as its own entry, even when the
 * same food is already loose in the day. A day can hold two helpings of a thing
 * at two points in it, and folding them together would be the day saying it was
 * eaten once.
 */
function insertLogDayFood(logId, name, qty, at) {
  editLogItems(logId, (items) => {
    const i = logDayDropIndex(items, { index: at.index, after: at.after, end: at.end });
    items.splice(i, 0, { food: name, qty });
    // Which rows are open is keyed by position, so everything below the new
    // entry has come down one place.
    insertLogGroupExpanded(logId, i);
  });
}

/**
 * A food crossing between a group and the day itself. The generic path below
 * can't carry these: one side isn't a food list at all, it's the day's mixed
 * list of groups and loose foods, so each direction is spelled out.
 */
function applyLogDayFoodDrag(drag, target) {
  const fromDay = logIdOfDayOwner(drag.owner);
  const toDay = logIdOfDayOwner(target.owner);

  if (fromDay && toDay) {
    // Moved around the day it's already in.
    editLogItems(fromDay, (items) => {
      const from = drag.index;
      if (!items[from]?.food) return;
      // Dropped back on itself — nothing to do, and the index maths below would
      // read the gap it leaves as a move by one place.
      if (target.index === from) return;
      const order = [...items.keys()];
      const [moved] = items.splice(from, 1);
      const [was] = order.splice(from, 1);
      const to = groupDropIndex(from, { index: target.index ?? null, after: target.after, end: target.end }, items.length);
      items.splice(to, 0, moved);
      order.splice(to, 0, was);
      reindexLogGroupExpanded(fromDay, order);
    });
    return;
  }

  if (fromDay) {
    // Out of the day and into one of its groups.
    const moved = logDayItems(fromDay)[drag.index];
    if (!moved?.food) return;
    const qty = moved.qty || 1;
    const name = moved.food;
    editLogItems(fromDay, (items) => {
      const i = drag.index;
      if (!items[i]?.food) return;
      shiftLogGroupExpanded(fromDay, i);
      return items.filter((_, n) => n !== i);
    });
    // A line of its own where the drop line came to rest, even when the group
    // already lists that food — the same rule the day itself follows.
    editLogGroupFoods(target.owner, (items) => {
      items.splice(foodDropIndex(items, target), 0, { item: name, qty });
    });
    return;
  }

  // Out of a group and loose in the day.
  const moved = foodDragApi(drag.scope).items(drag.owner)[drag.index];
  if (!moved) return;
  editLogGroupFoods(drag.owner, (items) => items.filter((_, n) => n !== drag.index));
  insertLogDayFood(toDay, moved.item, moved.qty || 1, target);
}

/** Stage the move the drop asks for. */
function applyFoodDrag(drag, target) {
  if (drag.kind === "group") {
    editLogItems(drag.owner, (items) => {
      if (!items[drag.index]) return;
      const from = drag.index;
      // The positions ride along: the same two splices over 0…n-1 say where
      // each group ended up, which is what renumbers the open ones below.
      const order = [...items.keys()];
      const [moved] = items.splice(from, 1);
      const [was] = order.splice(from, 1);
      const to = groupDropIndex(from, target, items.length);
      items.splice(to, 0, moved);
      order.splice(to, 0, was);
      // Which groups are open is keyed by position, so the same shuffle has to
      // reach those keys or the wrong groups come back open.
      reindexLogGroupExpanded(drag.owner, order);
    });
    return;
  }
  // Either end of the move being the day itself rather than a group.
  if (logIdOfDayOwner(drag.owner) || logIdOfDayOwner(target.owner)) {
    applyLogDayFoodDrag(drag, target);
    return;
  }
  const { items: listOf, edit } = foodDragApi(drag.scope);
  const sameGroup = target.owner === drag.owner;
  // Dropped back on itself — nothing to do, and the index maths below would read
  // the gap it leaves as a move by one place.
  if (sameGroup && target.index === drag.index) return;
  if (sameGroup) {
    edit(drag.owner, (items) => {
      const from = drag.index;
      if (!items[from]) return;
      // Out first, then the index — dropping below a row two places down means
      // the second place in what's left, not in the list it was counted from.
      const [moved] = items.splice(from, 1);
      items.splice(groupDropIndex(from, target, items.length), 0, moved);
    });
    return;
  }
  // Across groups: two staged edits, out of one list and into the other, so each
  // group keeps its own unsaved state and its own Save.
  const moved = listOf(drag.owner)[drag.index];
  if (!moved) return;
  edit(drag.owner, (items) => items.filter((_, n) => n !== drag.index));
  // Its own row where the line came to rest, even if the group already lists
  // that food — two rows of it is a group saying it's eaten twice.
  edit(target.owner, (items) => {
    items.splice(foodDropIndex(items, target), 0, { ...moved });
  });
}

for (const el of [groupsContentEl, logsContentEl]) el?.addEventListener("pointerdown", startFoodDrag);
// On the document, not the row: the pointer is captured to the grip, but the
// drag still has to end when the button comes up anywhere at all.
document.addEventListener("pointermove", moveFoodDrag);
document.addEventListener("pointerup", () => endFoodDrag(true));
document.addEventListener("pointercancel", () => endFoodDrag(false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") endFoodDrag(false);
});
