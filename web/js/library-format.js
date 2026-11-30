// Pure helpers for the Library tab (web/js/library.js): what kind of file a
// path is, walking the dashbook tree, and the HTML for the tree, CSV tables and
// JSON. No DOM, so node --test can cover them (test/web-library-format.test.js).
import { escapeHtml, attrEscape, dirOf } from "./format.js";
import { parseCsv } from "./csv.js";

// What a file is decides how it shows and whether it can be edited: markdown,
// CSV, JSON, JSONL and plain text render and edit; images and PDFs only render.
export const LIBRARY_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".heic"]);
export const LIBRARY_TEXT_EXTS = new Set([".md", ".json", ".jsonl", ".csv", ".txt"]);

/** ".md" for "notes/a.MD"; "" when there's no extension. */
export function libraryExt(path) {
  const i = String(path).lastIndexOf(".");
  return i === -1 ? "" : String(path).slice(i).toLowerCase();
}

export function isLibraryTextPath(path) {
  return LIBRARY_TEXT_EXTS.has(libraryExt(path));
}

export function isPdfPath(p) {
  return typeof p === "string" && p.toLowerCase().endsWith(".pdf");
}

export function isJsonPath(p) {
  return typeof p === "string" && p.toLowerCase().endsWith(".json");
}

export function countLibraryFiles(tree) {
  let n = tree.files.length;
  for (const d of tree.dirs) n += countLibraryFiles(d);
  return n;
}

/** The file entry at `path` anywhere in the tree, or null. */
export function findLibraryInTree(tree, path) {
  for (const f of tree.files) if (f.path === path) return f;
  for (const d of tree.dirs) {
    const hit = findLibraryInTree(d, path);
    if (hit) return hit;
  }
  return null;
}

/** The directory node at exactly `path` ("data/reports/health"), or null. */
export function findLibraryDir(tree, path) {
  let node = tree;
  for (const name of path.split("/")) {
    node = (node?.dirs || []).find((d) => d.name === name);
    if (!node) return null;
  }
  return node;
}

/** The folders a file sits in, outermost first: "a/b/c.md" → ["a", "a/b"]. */
export function libraryAncestors(path) {
  const parts = path.split("/");
  parts.pop();
  const out = [];
  let acc = "";
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p;
    out.push(acc);
  }
  return out;
}

/**
 * Where an image a markdown file names by relative path is served from.
 * Everything resolves against dashbook/ — the file's own path says where in it
 * we're standing — so one asset endpoint serves the lot. Null when the src is
 * absolute, a data: URL, or a `../` that would climb out of dashbook: those are
 * left alone.
 */
export function resolveLibraryImageSrc(src, filePath) {
  if (/^([a-z]+:)?\/\//i.test(src) || src.startsWith("/") || src.startsWith("data:")) return null;
  const resolved = dirOf(filePath || "").split("/").filter(Boolean);
  for (const part of src.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
      continue;
    }
    resolved.push(part);
  }
  return `/api/dashbook/assets/${resolved.map(encodeURIComponent).join("/")}`;
}

const JSON_TOKEN_RE = /("(?:\\.|[^"\\])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

/** Pretty-printed, syntax-highlighted JSON as HTML. */
export function highlightJson(text) {
  // Pretty-print when it parses; otherwise show the text as it is.
  let pretty;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); }
  catch { pretty = text; }
  // Tokenize the raw text and escape each piece on the way out: escaping first
  // turns every `"` into `&quot;`, so keys and strings would never match.
  let out = "";
  let last = 0;
  for (const m of pretty.matchAll(JSON_TOKEN_RE)) {
    const match = m[0];
    out += escapeHtml(pretty.slice(last, m.index));
    let cls = "json-number";
    if (match.startsWith('"')) cls = /:\s*$/.test(match) ? "json-key" : "json-string";
    else if (match === "true" || match === "false") cls = "json-bool";
    else if (match === "null") cls = "json-null";
    out += `<span class="${cls}">${escapeHtml(match)}</span>`;
    last = m.index + match.length;
  }
  return out + escapeHtml(pretty.slice(last));
}

const NUMERIC_CELL_RE = /^-?\$?\d{1,3}(,\d{3})*(\.\d+)?%?$|^-?\d+(\.\d+)?$/;

/** "num pos" / "num neg" / "num" for a number-looking CSV cell, "" otherwise. */
export function cellClass(raw) {
  const v = raw.trim();
  if (!v) return "";
  if (NUMERIC_CELL_RE.test(v)) {
    const n = parseFloat(v.replace(/[,$%]/g, ""));
    if (Number.isFinite(n)) {
      if (n < 0) return "num neg";
      if (n > 0) return "num pos";
      return "num";
    }
  }
  return "";
}

/** A CSV file as a table, with a row and column count above it. */
export function renderCsvTable(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) {
    return `<div class="empty">Empty CSV.</div>`;
  }
  const [header, ...body] = rows;
  const thead = `<thead><tr>${header.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${body
    .map((r) => {
      const cells = header.map((_, i) => {
        const v = r[i] ?? "";
        const cls = cellClass(v);
        return `<td${cls ? ` class="${cls}"` : ""}>${escapeHtml(v)}</td>`;
      }).join("");
      return `<tr>${cells}</tr>`;
    })
    .join("")}</tbody>`;
  const meta = `<div class="report-meta">${body.length} row${body.length === 1 ? "" : "s"} · ${header.length} column${header.length === 1 ? "" : "s"}</div>`;
  return `${meta}<div class="report-table-wrap"><table class="report-table">${thead}${tbody}</table></div>`;
}

/**
 * The tree's list items: folders first (open when in `expandedDirs`), then
 * files, the one at `activePath` marked active.
 */
export function renderLibraryTree(tree, depth, { expandedDirs, activePath }) {
  const parts = [];
  // Directories first
  for (const dir of tree.dirs) {
    const expanded = expandedDirs.has(dir.path);
    const safePath = attrEscape(dir.path);
    parts.push(
      `<li class="notes-dir" data-dir="${safePath}">` +
        `<button type="button" class="notes-dir-toggle${expanded ? " expanded" : ""}" data-dir="${safePath}" aria-expanded="${expanded}" style="--notes-depth:${depth}">` +
          `<span class="notes-dir-caret">${expanded ? "▾" : "▸"}</span>` +
          `<span class="notes-dir-name">${attrEscape(dir.name)}</span>` +
        `</button>` +
        `<ul class="notes-list notes-sublist"${expanded ? "" : " hidden"}>${renderLibraryTree(dir, depth + 1, { expandedDirs, activePath })}</ul>` +
      `</li>`
    );
  }
  // Then files
  for (const file of tree.files) {
    const safePath = attrEscape(file.path);
    const active = file.path === activePath ? " active" : "";
    parts.push(
      `<li><button class="note-item${active}" data-path="${safePath}" style="--notes-depth:${depth}">${attrEscape(file.name)}</button></li>`
    );
  }
  return parts.join("");
}
