// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import core from "./packages/core/lint.config.js";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.fx/**",
      "reports/**",
      ".stryker-tmp/**",
      ".pnpmfile.cjs",
      "**/fixtures/**",
      "!packages/*/test/integration/host/**",
      ".claude/worktrees/**",
    ],
  },
  {
    linterOptions: {
      // Suppression comments are refused: they are reported as warnings, and lint allows no warning (CODE-001).
      noInlineConfig: true,
      reportUnusedDisableDirectives: "error",
    },
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-expect-error": true, "ts-ignore": true, "ts-nocheck": true, "ts-check": false },
      ],
    },
  },
  {
    files: ["packages/*/test/integration/host/**"],
    rules: {
      "no-restricted-syntax": ["error", { selector: "TSModuleDeclaration", message: "A host file declares no global, module or namespace." }],
      "@typescript-eslint/triple-slash-reference": ["error", { lib: "never", path: "never", types: "never" }],
    },
  },
  {
    files: ["packages/*/test/integration/host/**/*.test.*"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "TSModuleDeclaration", message: "A host file declares no global, module or namespace." },
      { selector: "ExportNamedDeclaration", message: "A host test is a leaf: it exports nothing." },
      { selector: "ExportDefaultDeclaration", message: "A host test is a leaf: it exports nothing." },
      { selector: "ExportAllDeclaration", message: "A host test is a leaf: it exports nothing." },
      { selector: "TSExportAssignment", message: "A host test is a leaf: it exports nothing." },
      ],
    },
  },
  {
    files: ["packages/*/src/**", "packages/*/test/**"],
    ignores: ["packages/*/test/integration/host/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: ["**/host/**"], message: "A person's host file is imported by host tests only." }] }],
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
  ...core,
);
