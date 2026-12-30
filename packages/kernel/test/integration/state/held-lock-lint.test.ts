import { join } from "node:path";
import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const HELD_LOCK = "packages/kernel/src/state/held-lock.ts";
const OTHER = "packages/kernel/src/state/other-lock.ts";
const RESTRICTIONS = ["no-restricted-syntax", "no-restricted-globals", "@typescript-eslint/no-restricted-imports"];

const SQLITE = 'import { DatabaseSync } from "node:sqlite";\nexport const database = new DatabaseSync(":memory:");\n';

/** A module whose function passes `argument` to `method` of a database. */
function call(method: "exec" | "prepare", argument: string): string {
  return [
    "interface Database { exec(sql: string): unknown; prepare(sql: string): unknown }",
    "export function use(database: Database, name: string): unknown {",
    "  void name;",
    `  return database.${method}(${argument});`,
    "}",
    "",
  ].join("\n");
}

// Type information is off: the project service refuses a path that no file has.
const eslint = new ESLint({ cwd: repoRoot, overrideConfig: tseslint.configs.disableTypeChecked as Linter.Config });

/** The restriction rules that report an error for `text` read as `path`; a text that does not parse fails the test. */
async function refusals(path: string, text: string): Promise<string[]> {
  const [result] = await eslint.lintText(text, { filePath: join(repoRoot, path) });
  if (result === undefined) throw new Error(`eslint ignores ${path}`);
  expect(result.messages.filter((message) => message.fatal === true), text).toEqual([]);
  return result.messages.filter((message) => message.severity === 2 && RESTRICTIONS.includes(message.ruleId ?? "")).map((message) => message.ruleId ?? "");
}

describe("REQ-083/S-1 lint of the lock module", () => {
  it("REQ-083/S-1/AC-7 node:sqlite is an error in every file of the kernel but the lock module", async () => {
    expect(await refusals(OTHER, SQLITE)).not.toEqual([]);
    expect(await refusals(HELD_LOCK, SQLITE)).toEqual([]);
  });

  it("REQ-083/S-1/AC-7 a built query is an error in the lock module, a fixed one is not", async () => {
    const built = ["`BEGIN ${name}`", '"BEGIN " + name', "name", "name as string"];
    const missed: string[] = [];
    for (const method of ["exec", "prepare"] as const) {
      for (const argument of built) {
        if ((await refusals(HELD_LOCK, call(method, argument))).length === 0) missed.push(`${method}(${argument})`);
      }
    }
    // The module gains one import, and none of the others that the kernel is refused.
    if ((await refusals(HELD_LOCK, 'import { openDatabase } from "@factory/core";\nexport const open = openDatabase;\n')).length === 0) missed.push("@factory/core");
    expect(missed).toEqual([]);
    expect(await refusals(HELD_LOCK, call("exec", '"BEGIN EXCLUSIVE"'))).toEqual([]);
  });
});
