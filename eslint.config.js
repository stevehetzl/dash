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
    // Noisy on existing code; warn so `npm run lint` passes while they're cleaned up.
    rules: {
      "no-unused-vars": "warn",
      "no-empty": "warn",
      "no-useless-assignment": "warn",
      "preserve-caught-error": "warn",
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
