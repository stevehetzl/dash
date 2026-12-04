import { test } from "node:test";
import assert from "node:assert/strict";
import { unreviewedPackages, formatWarning } from "../scripts/check-install-scripts.js";

test("no unreviewed install scripts gives an empty list and no warning", () => {
  const names = unreviewedPackages('{ "allowScripts": [] }');
  assert.deepEqual(names, []);
  assert.equal(formatWarning(names), "");
});

test("unreviewed packages are listed in the warning", () => {
  const json = JSON.stringify({
    allowScripts: [
      { name: "some-native-pkg", changes: [{ key: "some-native-pkg@1.2.3", action: "pending" }] },
      { name: "other-pkg", changes: [] },
    ],
  });
  const names = unreviewedPackages(json);
  assert.deepEqual(names, ["some-native-pkg", "other-pkg"]);
  const warning = formatWarning(names);
  assert.match(warning, /2 dependencies have install scripts not approved/);
  assert.match(warning, /- some-native-pkg\n/);
  assert.match(warning, /- other-pkg\n/);
  assert.match(warning, /npm install-scripts approve <pkg>/);
});

test("a single package reads in the singular", () => {
  assert.match(formatWarning(["one-pkg"]), /1 dependency has an install script/);
});

test("output that isn't the expected shape throws", () => {
  assert.throws(() => unreviewedPackages("not json"));
  assert.throws(() => unreviewedPackages('{ "something": [] }'), /unexpected/);
});
