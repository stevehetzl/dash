// Small formatting helpers shared across the dashapp. Pure: no DOM, no fetch —
// test/web-format.test.js covers them under node.

/** Escape a string for HTML text. Expects a string. */
export function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Escape anything (stringified first) for an HTML attribute value. */
export function attrEscape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtMoney(n) {
  return (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function clampNum(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

// Paths are encoded a segment at a time — a file name is free to contain a
// character that would otherwise read as a separator.
export function encodePath(p) {
  return p.split("/").map(encodeURIComponent).join("/");
}

export function dirOf(path) {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}
