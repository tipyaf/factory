// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import core from "./packages/core/lint.config.js";

const TEST_MODULES = new Set(["vitest", "node:test"]);
const TEST_NAMES = new Set(["it", "test", "describe", "suite"]);

/**
 * The member read from a name: `it` in `v.it` and in `v["it"]`; none when the name is used alone.
 * @param {any} identifier
 */
function memberOf(identifier) {
  const { parent } = identifier;
  if (parent.type !== "MemberExpression" || parent.object !== identifier) return undefined;
  return parent.computed ? parent.property.value : parent.property.name;
}

/**
 * Whether a use of a name is a test function: a global, an import of a test module under any local name, the default import
 * (`test` in `node:test`), or a test function read from an import of the whole module (`v.it`). `test.mock` declares no test.
 * @param {import("eslint").Scope.Reference} reference
 */
function isTestFunction({ identifier, resolved }) {
  const definition = resolved?.defs[0];
  const member = memberOf(identifier);
  if (member === "mock") return false;
  if (definition === undefined) return TEST_NAMES.has(identifier.name);
  if (definition.type !== "ImportBinding") return false;
  const { node, parent: declaration } = definition;
  // `import x = require("...")` is an import binding too, with no such declaration.
  if (declaration?.type !== "ImportDeclaration" || !TEST_MODULES.has(String(declaration.source.value))) return false;
  if (node.type === "ImportNamespaceSpecifier") return TEST_NAMES.has(member);
  const imported = node.type === "ImportSpecifier" ? (node.imported.type === "Identifier" ? node.imported.name : String(node.imported.value)) : "default";
  return imported === "default" || TEST_NAMES.has(imported);
}

/**
 * Whether `child` runs only when a condition of its parent `node` holds.
 * @param {any} node
 * @param {any} child
 */
function isBranch(node, child) {
  if (node.type === "IfStatement" || node.type === "ConditionalExpression" || node.type === "SwitchCase") return child !== node.test;
  return node.type === "LogicalExpression" && child === node.right;
}

/**
 * Whether the code of `node`, outside the functions it declares, can skip the statements after `node`: a `return`, or a `break`
 * or `continue` whose loop, `switch` or label is not in `node`.
 * @param {any} node
 * @param {import("eslint").SourceCode.VisitorKeys} keys
 * @param {readonly string[]} held The jumps that stay in `node`: types of statement, and names of labels.
 * @returns {boolean}
 */
function canSkip(node, keys, held = []) {
  if (node.type === "ReturnStatement") return true;
  if (node.type === "BreakStatement" || node.type === "ContinueStatement") return !held.includes(node.label ? `${node.label.name}:` : node.type);
  if (/Function/.test(node.type)) return false;
  const inner = [...held];
  if (/^(For|While|DoWhile)/.test(node.type)) inner.push("BreakStatement", "ContinueStatement");
  if (node.type === "SwitchStatement") inner.push("BreakStatement");
  if (node.type === "LabeledStatement") inner.push(`${node.label.name}:`);
  return (keys[node.type] ?? []).some((key) => [node[key]].flat().some((child) => child && canSkip(child, keys, inner)));
}

/**
 * The name at the start of a function called: `it` in `it`, `it.runIf(x)` and `it.each(rows)`.
 * @param {any} callee
 */
function rootOf(callee) {
  let root = callee;
  while (root !== undefined && root.type !== "Identifier") root = root.callee ?? root.object ?? root.tag;
  return root;
}

/**
 * A test under a condition is left out without a trace, which `it.skip` is not (TST-003). Accepted: `runIf`, which the report
 * shows, and a loop, which makes one test per case. A rule and not a selector: a later block replaces `no-restricted-syntax`.
 *
 * Not seen: a loop over an empty or filtered list, the condition of a `while`, a loop that stops after the test; a `catch`; a
 * helper that declares tests and is called under a condition; a test function that a variable holds (`const t = it`,
 * `const { it: t } = v`, `test.extend`), that `require` or `import()` gives, or that a variable names (`v[name]`). This list is
 * not complete. Refused though it declares no test: a `mock` read from a member (`v.test.mock`).
 * @type {import("eslint").Rule.RuleModule}
 */
const noConditionalTest = {
  meta: {
    type: "problem",
    schema: [],
    messages: { conditional: "`{{name}}` is under a condition, so the test can be left out without a trace: declare it always. Only a host test may use `runIf`, on the platform." },
  },
  create(context) {
    const { scopeManager, visitorKeys } = context.sourceCode;
    return {
      "Program:exit"() {
        const references = scopeManager.scopes.flatMap((scope) => scope.references).filter(isTestFunction);
        /** @type {Set<any>} */
        const tests = new Set(references.map((reference) => reference.identifier));
        for (const node of tests) {
          // Up to the test around it: a condition above that one is its own finding.
          for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
            if (parent.type === "CallExpression" && parent.arguments.includes(child) && tests.has(rootOf(parent.callee))) break;
            const before = Array.isArray(parent.body) ? parent.body.slice(0, parent.body.indexOf(child)) : [];
            if (isBranch(parent, child) || before.some((/** @type {any} */ statement) => canSkip(statement, visitorKeys))) {
              context.report({ node, messageId: "conditional", data: { name: TEST_NAMES.has(memberOf(node)) ? context.sourceCode.getText(node.parent) : node.name } });
              break;
            }
          }
        }
      },
    };
  },
};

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
    files: ["**/*.test.*", "packages/*/test/**", "scripts/test/**"],
    plugins: { factory: { rules: { "no-conditional-test": noConditionalTest } } },
    rules: { "factory/no-conditional-test": "error" },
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
