import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { repoRoot, run, withTempWorkspace } from "../../support/temp-workspace.ts";
import { typescriptPin } from "../../support/typescript-pin.ts";

/** The `version` of the installed `typescript` package. */
async function installedTypescript(): Promise<string> {
  return (JSON.parse(await readFile(join(repoRoot, "node_modules", "typescript", "package.json"), "utf8")) as { version: string }).version;
}

describe("REQ-042/S-1 lint on typescript 7", () => {
  it("REQ-042/S-1/AC-4 pnpm lint exits 0 with no warning on the installed pinned typescript", async () => {
    await withTempWorkspace(async (dir) => {
      // The default heap of Node in the box, lower than on a Mac: the lint must fit in it.
      const result = await run("pnpm", ["lint"], dir, { NODE_OPTIONS: "--max-old-space-size=2144" });
      expect(result.stdout + result.stderr).not.toMatch(/\bwarning\b/);
      expect(result.code).toBe(0);
    });
    expect(await installedTypescript()).toBe(typescriptPin());
  });

  it("REQ-042/S-1/AC-5 the type-aware rule no-unnecessary-condition reports through the project service on typescript 7", async () => {
    const eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: join(repoRoot, "eslint.config.js") });
    const [result] = await eslint.lintText("declare const flag: true;\nif (flag) { void 0; }\n", {
      filePath: join(repoRoot, "scripts", "check-platform-tests.ts"),
    });

    const messages = result?.messages ?? [];
    expect(messages.filter((message) => message.fatal === true)).toEqual([]);
    expect(messages.map((message) => message.ruleId)).toContain("@typescript-eslint/no-unnecessary-condition");
    expect(await installedTypescript()).toBe(typescriptPin());
  });
});
