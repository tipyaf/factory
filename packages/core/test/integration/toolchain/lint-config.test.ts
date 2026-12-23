import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "..", "..", "..", "..", "..");
const CORE_RULES = ["no-restricted-syntax", "no-restricted-globals", "@typescript-eslint/no-restricted-imports"];

const DATABASE = "packages/core/src/db/database.ts";
const CORE_DB = "packages/core/src/db/rows.ts";
const CORE_IMPORT = "packages/core/src/import/reader.ts";
const CORE_TEST = "packages/core/test/integration/db/probe.test.ts";
const KERNEL = "packages/kernel/src/story/probe.ts";
const SCRIPT = "scripts/probe.ts";

const STATIC_SQLITE = 'import { DatabaseSync } from "node:sqlite";\nexport const database = new DatabaseSync(":memory:");\n';
const DYNAMIC_SQLITE = 'export const sqlite = await import("node:sqlite");\n';
const PARSE = 'export const value: unknown = JSON.parse("1");\n';

/** A module whose function calls `method` of a database with this argument. */
function call(method: "prepare" | "exec", argument: string): string {
  return [
    "interface Database { prepare(sql: string): unknown; exec(sql: string): unknown }",
    "export function use(database: Database, name: string, build: () => string, statement: { sql: string }): unknown {",
    "  void [name, build, statement];",
    `  return database.${method}(${argument});`,
    "}",
    "",
  ].join("\n");
}

// Type information is off: the linted paths need not exist, and the project service refuses a path that no file has.
const eslint = new ESLint({ cwd: repoRoot, overrideConfig: tseslint.configs.disableTypeChecked as Linter.Config });

/** The rules that report an error for `text` under `path`; a text that does not parse fails the test. */
async function errors(path: string, text: string): Promise<string[]> {
  const [result] = await eslint.lintText(text, { filePath: join(repoRoot, path) });
  if (result === undefined) throw new Error(`eslint ignores ${path}`);
  expect(result.messages.filter((message) => message.fatal === true), `${path}: ${text}`).toEqual([]);
  return result.messages.filter((message) => message.severity === 2).map((message) => message.ruleId ?? "");
}

/** The rules of the core lint list that report an error for `text` under `path`. */
async function coreErrors(path: string, text: string): Promise<string[]> {
  return (await errors(path, text)).filter((rule) => CORE_RULES.includes(rule));
}

describe("REQ-059/S-1 lint of packages/core", () => {
  it("REQ-059/S-1/AC-5 the forbidden imports and calls are errors", async () => {
    const refused: readonly (readonly [path: string, text: string])[] = [
      [CORE_IMPORT, STATIC_SQLITE],
      [CORE_IMPORT, DYNAMIC_SQLITE],
      [CORE_IMPORT, 'export const sqlite = process.getBuiltinModule("node:sqlite");\n'],
      [KERNEL, STATIC_SQLITE],
      [KERNEL, DYNAMIC_SQLITE],
      [SCRIPT, STATIC_SQLITE],
      [KERNEL, 'import { openDatabase } from "@factory/core";\nexport const open = openDatabase;\n'],
      [KERNEL, 'import { openDatabase } from "@factory/core/src/db/database.ts";\nexport const open = openDatabase;\n'],
      [KERNEL, 'import { openDatabase } from "../../../core/src/db/database.ts";\nexport const open = openDatabase;\n'],
      [KERNEL, 'export const core = await import("@factory/core");\n'],
      [KERNEL, 'export const core = await import("../../../core/src/db/database.ts");\n'],
      [CORE_DB, PARSE],
      [CORE_DB, 'import { parse } from "yaml";\nexport const value: unknown = parse("1");\n'],
      [CORE_IMPORT, "export const read = JSON.parse;\n"],
      [CORE_IMPORT, "export const load = (name: string): Promise<unknown> => import(name);\n"],
      [CORE_IMPORT, 'import { createRequire } from "node:module";\nexport const load = createRequire(import.meta.url);\n'],
      [DATABASE, call("prepare", "`SELECT * FROM ${name}`")],
      [DATABASE, call("prepare", "name")],
      [DATABASE, call("prepare", '"SELECT * FROM " + name')],
      [DATABASE, call("prepare", "build()")],
      [DATABASE, call("exec", "name")],
      [DATABASE, call("prepare", "name as string")],
      [DATABASE, call("prepare", "name!")],
      [DATABASE, call("prepare", "`SELECT * FROM ${name}` as string")],
      [DATABASE, call("prepare", "name").replace("database.prepare(", 'database["prepare"](')],
      [CORE_IMPORT, "export const read = (text: string): unknown => (JSON as { parse(text: string): unknown }).parse(text);\n"],
      [CORE_IMPORT, 'export const value: unknown = JSON!.parse("1");\n'],
      [CORE_IMPORT, 'export const value: unknown = JSON[`parse`]("1");\n'],
      [CORE_IMPORT, 'export const value: unknown = globalThis["JSON"].parse("1");\n'],
      [CORE_IMPORT, 'export const yaml = await import("yaml");\n'],
      [CORE_DB, 'export const yaml = await import("yaml");\n'],
      [KERNEL, 'export { openDatabase } from "../../../kernel/../core/src/db/database.ts";\n'],
      [KERNEL, 'export { openDatabase } from "../../src/../../core/src/db/database.ts";\n'],
      [KERNEL, 'export const core = await import("../../../kernel/../core/src/db/database.ts");\n'],
      [CORE_IMPORT, 'const { "getBuiltinModule": load } = process;\nexport const sqlite = load("node:sqlite");\n'],
      [CORE_IMPORT, 'export const sqlite = process[`getBuiltinModule`]("node:sqlite");\n'],
    ];
    const missed: string[] = [];
    for (const [path, text] of refused) {
      if ((await coreErrors(path, text)).length === 0) missed.push(`${path}: ${text}`);
    }
    expect(missed).toEqual([]);
  });

  it("REQ-059/S-1/AC-5 the allowed files pass where their neighbours are refused, and host files stay refused", async () => {
    const pairs: readonly { text: string; allowed: readonly string[]; refused: string }[] = [
      { text: STATIC_SQLITE, allowed: [DATABASE, CORE_TEST], refused: CORE_DB },
      { text: DYNAMIC_SQLITE, allowed: [CORE_TEST], refused: CORE_DB },
      { text: PARSE, allowed: ["packages/core/src/rules/boundary.ts"], refused: "packages/core/src/rules/other.ts" },
    ];
    for (const { text, allowed, refused } of pairs) {
      for (const path of allowed) expect(await coreErrors(path, text), `${path}: ${text}`).toEqual([]);
      expect(await coreErrors(refused, text), `${refused}: ${text}`).not.toEqual([]);
    }
    for (const argument of ['"SELECT 1"', "`SELECT 1`", "statement.sql"]) {
      expect(await coreErrors(DATABASE, call("prepare", argument)), argument).toEqual([]);
    }
    const host = 'import { value } from "../../test/integration/host/person-helper.ts";\nexport const copy: unknown = value;\n';
    for (const path of [CORE_DB, DATABASE]) expect(await errors(path, host), path).toContain("no-restricted-imports");
  });

  it("REQ-059/S-1/AC-5 every block of the core lint list only restricts", async () => {
    const url = pathToFileURL(join(repoRoot, "packages", "core", "lint.config.js")).href;
    const { default: blocks } = (await import(url)) as { default: readonly Linter.Config[] };
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      const label = JSON.stringify(block);
      expect(Object.keys(block), label).not.toContain("linterOptions");
      // ESLint reads a block that holds `ignores` alone, with or without a name, as a global ignore.
      expect(Object.keys(block).filter((key) => key !== "name"), label).not.toEqual(["ignores"]);
      for (const [rule, setting] of Object.entries(block.rules ?? {})) {
        expect(CORE_RULES, label).toContain(rule);
        const severity: unknown = Array.isArray(setting) ? setting[0] : setting;
        expect(["error", "warn", 1, 2], label).toContain(severity);
      }
    }
  });
});
