import { test } from "node:test";
import assert from "node:assert/strict";
import { routeLibraryPath, routeSegments } from "../web/js/route.js";

test("routeSegments splits the path and decodes each segment on its own", () => {
  assert.deepEqual(routeSegments("/"), []);
  assert.deepEqual(routeSegments("/nutrition"), ["nutrition"]);
  assert.deepEqual(routeSegments("/library/notes/a%20b.md"), ["library", "notes", "a b.md"]);
  // An encoded slash stays inside its segment.
  assert.deepEqual(routeSegments("/library/a%2Fb.md"), ["library", "a/b.md"]);
  // A malformed escape is kept as typed.
  assert.deepEqual(routeSegments("/library/100%"), ["library", "100%"]);
});

test("routeLibraryPath reads the file a /library route deep-links to", () => {
  assert.equal(routeLibraryPath("/library/notes/food/chili.md"), "notes/food/chili.md");
  assert.equal(routeLibraryPath("/library"), "");
  assert.equal(routeLibraryPath("/"), "");
});

test("routeLibraryPath maps the retired tabs' links onto their folders", () => {
  assert.equal(routeLibraryPath("/notes/a.md"), "notes/a.md");
  assert.equal(routeLibraryPath("/reports/pnc/x.csv"), "data/reports/pnc/x.csv");
  assert.equal(routeLibraryPath("/images/cat.png"), "images/cat.png");
  assert.equal(routeLibraryPath("/nutrition/whatever"), "");
});
