import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeHtml, attrEscape, fmtMoney, clampNum, encodePath, dirOf } from "../web/js/format.js";

test("escapeHtml escapes the five HTML specials", () => {
  assert.equal(escapeHtml(`<a href="x">Tom & Jerry's</a>`), "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;");
  assert.equal(escapeHtml("plain"), "plain");
});

test("attrEscape stringifies before escaping", () => {
  assert.equal(attrEscape(42), "42");
  assert.equal(attrEscape(`"q" & <t>`), "&quot;q&quot; &amp; &lt;t&gt;");
});

test("fmtMoney puts the sign before the dollar and keeps two decimals", () => {
  assert.match(fmtMoney(12.5), /^\$12[.,]50$/);
  assert.match(fmtMoney(-3), /^−\$3[.,]00$/);
});

test("clampNum keeps a value within bounds", () => {
  assert.equal(clampNum(5, 0, 10), 5);
  assert.equal(clampNum(-1, 0, 10), 0);
  assert.equal(clampNum(11, 0, 10), 10);
});

test("encodePath encodes each segment but keeps the separators", () => {
  assert.equal(encodePath("notes/food/chili & beans.md"), "notes/food/chili%20%26%20beans.md");
  assert.equal(encodePath("a/b?c#d"), "a/b%3Fc%23d");
});

test("dirOf returns the parent path, or empty at the top", () => {
  assert.equal(dirOf("notes/food/chili.md"), "notes/food");
  assert.equal(dirOf("readme.md"), "");
});
