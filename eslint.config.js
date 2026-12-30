import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores(["dist", "dist-native", "dist-e2e", "coverage", "native", "playwright-report", "test-results"]),
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat["recommended-latest"],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2021,
      globals: globals.browser,
    },
  },
  {
    // Build tooling and the asset scripts run in Node, not the browser.
    files: [
      "vite.config.ts",
      "vitest.config.ts",
      "playwright.config.ts",
      "src/csp.ts",
      "scripts/**/*.mjs",
      "e2e/**/*.mjs",
      "eslint.config.js",
    ],
    languageOptions: { globals: globals.node },
  },
  {
    // Playwright: its fixtures' `use` is not React's.
    files: ["e2e/**/*.ts"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  {
    files: ["scripts/**/*.mjs", "e2e/**/*.mjs", "eslint.config.js"],
    extends: [js.configs.recommended],
  },
]);
