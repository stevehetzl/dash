import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadTools } from "../src/tools/loader.js";

// A fixture tools/ directory: one healthy tool and several that fail to load in
// different ways. One broken tool must not stop the others from loading.
const toolsDir = mkdtempSync(join(tmpdir(), "dash-loader-"));
after(() => rmSync(toolsDir, { recursive: true, force: true }));

function tool(dir, files) {
  mkdirSync(join(toolsDir, dir));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(toolsDir, dir, name), body);
}

const healthy = (name) => `export default {
  name: "${name}",
  tools: [{ name: "${name}_ping", description: "ping", input_schema: { type: "object", properties: {} } }],
  systemPrompt: "[${name}]",
  createHandler: () => async () => "pong from ${name}",
};
`;

tool("a-good", { "skill.js": healthy("a-good") });
// Throws while its module body runs.
tool("b-throws-on-import", { "skill.js": `throw new Error("boom on import");\nexport default {};\n` });
// Like jobs → pnc-csv-export.js → plaid/legacy on a stale node_modules: a nested
// import of a package subpath that doesn't exist.
tool("c-missing-package", {
  "skill.js": `import "./job.js";\nexport default { name: "c", tools: [], createHandler: () => async () => "" };\n`,
  "job.js": `import "dash-no-such-package/legacy";\n`,
});
tool("d-handler-throws", {
  "skill.js": `export default { name: "d", tools: [], createHandler() { throw new Error("boom in createHandler"); } };\n`,
});
tool("e-good", { "skill.js": healthy("e-good") });

test("a tool that fails to load is skipped and logged; the rest still load", async () => {
  const errors = [];
  const origError = console.error;
  const origLog = console.log;
  console.error = (...args) => errors.push(args.join(" "));
  console.log = () => {};
  let result;
  try {
    result = await loadTools({}, { toolsDir });
  } finally {
    console.error = origError;
    console.log = origLog;
  }

  // Directory order is up to the filesystem, so compare sorted.
  assert.deepEqual(result.tools.map((t) => t.name).sort(), ["a-good_ping", "e-good_ping"]);
  assert.equal(await result.handleToolCall("a-good_ping", {}), "pong from a-good");
  assert.equal(await result.handleToolCall("e-good_ping", {}), "pong from e-good");

  errors.sort();
  assert.equal(errors.length, 3);
  assert.match(errors[0], /❌ Tool "b-throws-on-import" failed to load: boom on import/);
  assert.match(errors[1], /❌ Tool "c-missing-package" failed to load: .*dash-no-such-package/);
  assert.match(errors[2], /❌ Tool "d-handler-throws" failed to load: boom in createHandler/);
});
