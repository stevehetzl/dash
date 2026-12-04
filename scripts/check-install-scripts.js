// List dependencies whose install scripts aren't approved in package.json's
// `allowScripts`. npm skips those scripts and only notes it at the end of the
// install output, which is easy to miss; this makes it loud.
//
//   node scripts/check-install-scripts.js           # warn, exit 0 (install-deps.sh)
//   node scripts/check-install-scripts.js --strict  # warn, exit 1 if any (CI)
//
// Reads `npm install-scripts ls --json`, which prints
// { "allowScripts": [{ "name": "<pkg>", "changes": [...] }, ...] }.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Package names from `npm install-scripts ls --json` output; throws on output it can't read. */
export function unreviewedPackages(jsonText) {
  const parsed = JSON.parse(jsonText);
  const list = parsed?.allowScripts;
  if (!Array.isArray(list)) throw new Error("unexpected `npm install-scripts ls --json` output");
  return list.map((entry) => (typeof entry === "string" ? entry : entry?.name)).filter(Boolean);
}

/** The warning to print for those packages, or "" when there are none. */
export function formatWarning(names) {
  if (names.length === 0) return "";
  return [
    `⚠️  ${names.length} dependenc${names.length === 1 ? "y has an install script" : "ies have install scripts"} not approved in package.json "allowScripts", so npm skipped ${names.length === 1 ? "it" : "them"}:`,
    ...names.map((n) => `   - ${n}`),
    "   Review each one, then run `npm install-scripts approve <pkg>` (or `deny <pkg>`).",
  ].join("\n");
}

function main() {
  const strict = process.argv.includes("--strict");
  const out = execFileSync("npm", ["install-scripts", "ls", "--json"], { encoding: "utf8" });
  const names = unreviewedPackages(out);
  if (names.length === 0) {
    console.log("✅ No dependencies with unapproved install scripts");
    return;
  }
  console.error(formatWarning(names));
  if (strict) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
