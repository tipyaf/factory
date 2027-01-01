import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMacosList } from "../../../../../scripts/test-platform.ts";
import { parseScopeTable } from "../../../src/check/check-scope.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const RECORD = "packages/kernel/test/fixtures/platform/mac-proof.txt";
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "reports", ".stryker-tmp"]);

interface Computed {
  readonly tests: readonly { readonly path: string }[];
  readonly problems: readonly Problem[];
}

const sortedLines = (text: string): string[] => text.split("\n").filter((line) => line !== "").sort();

/** The test files that Vitest lists for the macOS configuration. What the configuration writes goes with its own temp folder. */
async function listedByVitest(): Promise<string[]> {
  const temp = await mkdtemp(join(tmpdir(), "fx-platform-record-"));
  try {
    const vitest = join(repoRoot, "node_modules", "vitest", "vitest.mjs");
    const result = await run(process.execPath, [vitest, "list", "--filesOnly", "-c", "vitest.integration.macos.config.ts"], repoRoot, { TMPDIR: temp });
    expect(result.code, result.stderr).toBe(0);
    return sortedLines(result.stdout);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** The TypeScript files under `folder`, with their paths from the root of the repository. */
async function typeScriptFiles(folder: string): Promise<{ path: string; text: string }[]> {
  const files: { path: string; text: string }[] = [];
  for (const entry of await readdir(join(repoRoot, folder), { withFileTypes: true })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) files.push(...(await typeScriptFiles(path)));
    else if (entry.isFile() && entry.name.endsWith(".ts")) files.push({ path, text: await readFile(join(repoRoot, path), "utf8") });
  }
  return files;
}

describe("REQ-095/S-1 what the Mac proves", () => {
  it("REQ-095/S-1/AC-5 the record names the files that Vitest lists, and the computation finds the files of the list", async () => {
    // The record comes first, and the computation is loaded after it: a wrong record shows before the code is written.
    expect(sortedLines(await readFile(join(repoRoot, RECORD), "utf8"))).toEqual(await listedByVitest());

    const { platformTests } = await import("../../../src/check/platform-tests.ts");
    const read = parseScopeTable(await readFile(join(repoRoot, ".factory", "check-scope.yaml"), "utf8"));
    const signs = "table" in read ? read.table.platformTests : undefined;
    if (signs === undefined) throw new Error("the table of this repository has no valid signs");
    const files = [...(await typeScriptFiles("packages")), ...(await typeScriptFiles("scripts"))];
    const { tests, problems }: Computed = platformTests(files, signs);
    expect(problems).toEqual([]);
    expect(tests.map(({ path }) => path).sort()).toEqual([...readMacosList(repoRoot)].sort());
  });
});
