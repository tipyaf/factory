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
      // Plain mistakes that a reviewer misses (REQ-067): each blocks at once, without a list of accepted findings.
      "array-callback-return": "error",
      "no-unreachable-loop": "error",
      "no-unmodified-loop-condition": "error",
    },
  },
  {
    files: ["**/*.ts"],
    // `considerDefaultExhaustiveForUnions` stays off: with it, a new case would pass unseen under `default`.
    rules: { "@typescript-eslint/switch-exhaustiveness-check": "error" },
  },
  {
    // Functions too complex or too long (REQ-067). The known ones are in eslint-suppressions.json; `fx check accepted` refuses
    // a new one, or a higher count, without a written reason.
    files: ["packages/*/src/**", "scripts/*"],
    rules: { complexity: ["error", 25], "max-lines-per-function": ["error", 100] },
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
