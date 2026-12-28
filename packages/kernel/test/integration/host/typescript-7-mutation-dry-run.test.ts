import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run } from "../../support/temp-workspace.ts";
import { typescriptPin } from "../../support/typescript-pin.ts";

/** The `version` of the installed `typescript` package. */
async function installedTypescript(): Promise<string> {
  return (JSON.parse(await readFile(join(repoRoot, "node_modules", "typescript", "package.json"), "utf8")) as { version: string }).version;
}

// A host test (written by a person, never run by the story loop): Stryker's logging server needs a local port,
// which the agent sandbox forbids. It runs the dry run of CI on the repository itself; a dry run leaves no report and
// Stryker removes its `.stryker-tmp/` folder (`cleanTempDir: always`).
describe("REQ-042/S-1 mutation dry run on typescript 7 (host test)", () => {
  it("REQ-042/S-1/AC-6 pnpm mutation --dry-run exits 0 on the installed pinned typescript", async () => {
    const result = await run("pnpm", ["mutation", "--dry-run"], repoRoot);
    expect(result.stdout + result.stderr).not.toContain("ERR_PNPM");
    expect(result.code).toBe(0);
    expect(await installedTypescript()).toBe(typescriptPin());
  }, 1_800_000);
});
