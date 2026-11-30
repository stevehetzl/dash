import js from "@eslint/js";
import globals from "globals";

export default [
  {
    ignores: [
      "node_modules/",
      "logs/",
      "data/",
      "voice/",
      "avatars/",
      "storage/",
      ".venv/",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      // `const { a, ...rest } = obj` is the idiom for dropping keys; `a` is unused by design.
      "no-unused-vars": ["error", { ignoreRestSiblings: true }],
      // Best-effort `catch {}` (cleanup, localStorage, JSON fallbacks) is deliberate here;
      // other empty blocks are still errors.
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  // Puppeteer page.evaluate() callbacks run in the page, where `document` exists.
  {
    files: ["src/tools/browser/**/*.js"],
    languageOptions: {
      globals: { document: "readonly" },
    },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
  },
  // The dashapp front end: classic browser scripts loaded by web/index.html.
  {
    files: ["web/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: { ...globals.browser, marked: "readonly", pdfjsLib: "readonly" },
    },
  },
  {
    files: ["web/sw.js"],
    languageOptions: {
      globals: { ...globals.serviceworker },
    },
  },
];
