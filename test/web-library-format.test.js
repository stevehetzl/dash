import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cellClass,
  countLibraryFiles,
  findLibraryDir,
  findLibraryInTree,
  highlightJson,
  isJsonPath,
  isLibraryTextPath,
  isPdfPath,
  libraryAncestors,
  libraryExt,
  renderCsvTable,
  renderLibraryTree,
  resolveLibraryImageSrc,
} from "../web/js/library-format.js";

const tree = {
  dirs: [
    {
      name: "notes",
      path: "notes",
      dirs: [{ name: "food", path: "notes/food", dirs: [], files: [{ name: "chili.md", path: "notes/food/chili.md" }] }],
      files: [{ name: "todo.md", path: "notes/todo.md" }],
    },
    {
      name: "data",
      path: "data",
      dirs: [{ name: "reports", path: "data/reports", dirs: [{ name: "health", path: "data/reports/health", dirs: [], files: [] }], files: [] }],
      files: [],
    },
  ],
  files: [{ name: "README.md", path: "README.md" }],
};

test("libraryExt and the file-kind checks", () => {
  assert.equal(libraryExt("notes/a.MD"), ".md");
  assert.equal(libraryExt("Makefile"), "");
  assert.equal(isLibraryTextPath("a/b.jsonl"), true);
  assert.equal(isLibraryTextPath("a/b.png"), false);
  assert.equal(isPdfPath("x/Report.PDF"), true);
  assert.equal(isPdfPath(null), false);
  assert.equal(isJsonPath("x.json"), true);
  assert.equal(isJsonPath("x.jsonl"), false);
});

test("countLibraryFiles and findLibraryInTree walk the whole tree", () => {
  assert.equal(countLibraryFiles(tree), 3);
  assert.equal(findLibraryInTree(tree, "notes/food/chili.md").name, "chili.md");
  assert.equal(findLibraryInTree(tree, "notes/missing.md"), null);
});

test("findLibraryDir walks to the one exact path", () => {
  assert.equal(findLibraryDir(tree, "data/reports/health").path, "data/reports/health");
  assert.equal(findLibraryDir(tree, "health"), null);
  assert.equal(findLibraryDir(tree, "notes/nope"), null);
});

test("libraryAncestors lists the folders a file sits in, outermost first", () => {
  assert.deepEqual(libraryAncestors("a/b/c.md"), ["a", "a/b"]);
  assert.deepEqual(libraryAncestors("top.md"), []);
});

test("resolveLibraryImageSrc resolves against the file's folder inside dashbook", () => {
  assert.equal(resolveLibraryImageSrc("img/x.png", "notes/food/chili.md"), "/api/dashbook/assets/notes/food/img/x.png");
  assert.equal(resolveLibraryImageSrc("../../images/a b.png", "notes/food/chili.md"), "/api/dashbook/assets/images/a%20b.png");
  assert.equal(resolveLibraryImageSrc("./x.png", "top.md"), "/api/dashbook/assets/x.png");
});

test("resolveLibraryImageSrc leaves absolute, data: and escaping srcs alone", () => {
  assert.equal(resolveLibraryImageSrc("https://example.com/x.png", "a.md"), null);
  assert.equal(resolveLibraryImageSrc("//cdn.example.com/x.png", "a.md"), null);
  assert.equal(resolveLibraryImageSrc("/abs.png", "a.md"), null);
  assert.equal(resolveLibraryImageSrc("data:image/png;base64,AAA", "a.md"), null);
  assert.equal(resolveLibraryImageSrc("../x.png", "a.md"), null);
});

test("highlightJson pretty-prints, escapes, and wraps numbers, booleans and nulls", () => {
  const html = highlightJson('{"a":1,"b":"<x>","c":true,"d":null}');
  assert.ok(html.startsWith("{\n  "));
  assert.match(html, /<span class="json-number">1<\/span>/);
  assert.match(html, /<span class="json-bool">true<\/span>/);
  assert.match(html, /<span class="json-null">null<\/span>/);
  assert.match(html, /&lt;x&gt;/);
  assert.doesNotMatch(html, /<x>/);
});

test("highlightJson wraps keys and string values, escaped", () => {
  assert.equal(
    highlightJson('{"a":"x"}'),
    '{\n  <span class="json-key">&quot;a&quot;:</span> <span class="json-string">&quot;x&quot;</span>\n}'
  );
  const html = highlightJson(JSON.stringify({ "<k>": 'a & <b> "q" 42 true' }));
  assert.match(html, /<span class="json-key">&quot;&lt;k&gt;&quot;:<\/span>/);
  assert.match(html, /<span class="json-string">&quot;a &amp; &lt;b&gt; \\&quot;q\\&quot; 42 true&quot;<\/span>/);
  // Numbers and words inside a string stay part of the string.
  assert.doesNotMatch(html, /json-number|json-bool/);
  assert.doesNotMatch(html, /<b>|<k>/);
});

test("highlightJson leaves text that isn't JSON as it is, escaped", () => {
  assert.equal(highlightJson("not <json>"), "not &lt;json&gt;");
  assert.equal(highlightJson('oops "a" & <b>'), 'oops <span class="json-string">&quot;a&quot;</span> &amp; &lt;b&gt;');
});

test("cellClass flags numbers by sign", () => {
  assert.equal(cellClass("$1,234.50"), "num pos");
  assert.equal(cellClass("-12"), "num neg");
  assert.equal(cellClass("0"), "num");
  assert.equal(cellClass("5%"), "num pos");
  assert.equal(cellClass("abc"), "");
  assert.equal(cellClass("  "), "");
});

test("renderCsvTable draws the header, the rows and a count", () => {
  const html = renderCsvTable("name,amount\n<b>,-5\ncoffee,3");
  assert.match(html, /2 rows · 2 columns/);
  assert.match(html, /<th>name<\/th><th>amount<\/th>/);
  assert.match(html, /<td>&lt;b&gt;<\/td><td class="num neg">-5<\/td>/);
  assert.equal(renderCsvTable(""), `<div class="empty">Empty CSV.</div>`);
});

test("renderLibraryTree opens the expanded folders and marks the active file", () => {
  const html = renderLibraryTree(tree, 0, { expandedDirs: new Set(["notes"]), activePath: "notes/todo.md" });
  assert.match(html, /class="notes-dir-toggle expanded" data-dir="notes" aria-expanded="true"/);
  assert.match(html, /class="notes-dir-toggle" data-dir="notes\/food" aria-expanded="false"/);
  assert.match(html, /<ul class="notes-list notes-sublist" hidden>/);
  assert.match(html, /class="note-item active" data-path="notes\/todo.md" style="--notes-depth:1"/);
  assert.match(html, /class="note-item" data-path="README.md" style="--notes-depth:0"/);
  // Folders come before files at each level.
  assert.ok(html.indexOf('data-dir="data"') < html.indexOf('data-path="README.md"'));
});
