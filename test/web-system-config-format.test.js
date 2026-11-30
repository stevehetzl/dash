import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cloneSystemConfig, systemFieldSort, renderSystemField, renderSystemJob, parseSystemValue,
} from "../web/js/system-config-format.js";

test("cloneSystemConfig deep-copies, and starts empty for nothing", () => {
  const config = { jobs: { a: { interval: 5 } } };
  const copy = cloneSystemConfig(config);
  copy.jobs.a.interval = 9;
  assert.equal(config.jobs.a.interval, 5);
  assert.deepEqual(cloneSystemConfig(null), { jobs: {} });
});

test("systemFieldSort puts interval first, then alphabetical", () => {
  const keys = Object.entries({ zeta: 1, alpha: 2, interval: 3 }).sort(systemFieldSort).map(([k]) => k);
  assert.deepEqual(keys, ["interval", "alpha", "zeta"]);
});

test("renderSystemField picks the input for the value's type and escapes", () => {
  assert.match(renderSystemField("j", "on", true), /data-type="boolean" type="checkbox" checked/);
  assert.match(renderSystemField("j", "max_items", 3), /data-type="number"[^>]*value="3"/);
  assert.match(renderSystemField("j", "max_items", 3), />max items</);
  assert.match(renderSystemField("j", "s", 'a"b'), /value="a&quot;b"/);
  assert.match(renderSystemField("j", "list", [1, 2]), /<textarea[^>]*data-type="json">\[\n {2}1,\n {2}2\n\]<\/textarea>/);
  assert.match(renderSystemField("<j>", "k", 1), /data-job="&lt;j&gt;"/);
});

test("renderSystemJob shows enabled on its own and the rest as fields", () => {
  const html = renderSystemJob("digest", { enabled: false, interval: 60 });
  assert.match(html, /system-job-name">digest</);
  assert.match(html, /data-key="enabled" data-type="boolean" type="checkbox" \s/);
  assert.match(html, /data-key="interval"/);
  assert.match(renderSystemJob("x", null), /No options\./);
  assert.match(renderSystemJob("x", {}), /data-key="enabled"[^>]*checked/);
});

test("parseSystemValue reads each type back", () => {
  assert.equal(parseSystemValue("boolean", { checked: true, value: "on" }), true);
  assert.equal(parseSystemValue("number", { value: "42" }), 42);
  assert.equal(parseSystemValue("number", { value: "" }), null);
  assert.deepEqual(parseSystemValue("json", { value: '{"a":1}' }), { a: 1 });
  assert.equal(parseSystemValue("string", { value: "hi" }), "hi");
});

test("parseSystemValue throws on a bad number or bad JSON", () => {
  assert.throws(() => parseSystemValue("number", { value: "abc" }), /Invalid number/);
  assert.throws(() => parseSystemValue("json", { value: "{" }));
});
