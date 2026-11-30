import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../web/js/csv.js";

test("parseCsv splits rows and fields", () => {
  assert.deepEqual(parseCsv("a,b,c\n1,2,3"), [["a", "b", "c"], ["1", "2", "3"]]);
});

test("parseCsv handles quotes, escaped quotes, and commas/newlines inside quotes", () => {
  assert.deepEqual(parseCsv(`name,note\n"Smith, J","said ""hi""\nthen left"`), [
    ["name", "note"],
    ["Smith, J", `said "hi"\nthen left`],
  ]);
});

test("parseCsv accepts CRLF and drops the trailing empty row", () => {
  assert.deepEqual(parseCsv("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a,b\n1,2\n"), [["a", "b"], ["1", "2"]]);
});

test("parseCsv keeps empty fields", () => {
  assert.deepEqual(parseCsv("a,,c\n,,"), [["a", "", "c"], ["", "", ""]]);
});

test("parseCsv of nothing is no rows", () => {
  assert.deepEqual(parseCsv(""), []);
});
