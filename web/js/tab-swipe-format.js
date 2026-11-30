// The mobile tab swipe's arithmetic: which way a touch is going, how far the
// panels follow the finger, and whether letting go changes tab. No DOM —
// test/web-tab-swipe-format.test.js covers it under node.

export const COMMIT_FRACTION = 0.25;     // % of width to commit
export const COMMIT_VELOCITY = 0.5;      // px/ms — flick threshold
export const AXIS_RATIO = 1.2;           // horizontal must beat vertical by this
const AXIS_SLOP = 8;                     // px moved before the axis is decided

/** "pending" until the finger has moved, then "horizontal" or "vertical". */
export function swipeAxis(dx, dy) {
  if (Math.abs(dx) < AXIS_SLOP && Math.abs(dy) < AXIS_SLOP) return "pending";
  return Math.abs(dx) > Math.abs(dy) * AXIS_RATIO ? "horizontal" : "vertical";
}

/** How far the panels move for a drag of dx: a quarter, rubber-band, with no neighbor that way. */
export function dragOffset(dx, hasPrev, hasNext) {
  if (dx > 0 && !hasPrev) return dx * 0.25;
  if (dx < 0 && !hasNext) return dx * 0.25;
  return dx;
}

/**
 * On release: "next", "prev", or "back" (spring back). Commits when the drag
 * passed a quarter of the width, or was a flick that way.
 */
export function swipeOutcome({ dx, vx, width, hasPrev, hasNext }) {
  const flick = Math.abs(vx) > COMMIT_VELOCITY;
  const moved = Math.abs(dx) > width * COMMIT_FRACTION;
  if (dx < 0 && hasNext && (moved || (flick && vx < 0))) return "next";
  if (dx > 0 && hasPrev && (moved || (flick && vx > 0))) return "prev";
  return "back";
}
