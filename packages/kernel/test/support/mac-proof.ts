import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseScopeTable } from "../../src/check/check-scope.ts";
import { platformTests, type PlatformSigns, type PlatformTests, type SourceText } from "../../src/check/platform-tests.ts";
import { run, type RunResult } from "./temp-workspace.ts";

/** REQ-095: what the Mac proves, in a tree `root`: this repository or a copy of it. */

export const LINUX_CONFIG = "vitest.integration.linux.config.ts";
export const MACOS_CONFIG = "vitest.integration.macos.config.ts";
export const SCOPE_TABLE_PATH = ".factory/check-scope.yaml";

const RECORD = "packages/kernel/test/fixtures/platform/mac-proof.txt";
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "reports", ".stryker-tmp"]);
const INTEGRATION_TEST = /^(?:packages\/[^/]+|scripts)\/test\/integration\/.*\.test\.ts$/;

export const sortedLines = (text: string): string[] => text.split("\n").filter((line) => line !== "").sort();

/** Runs `vitest list` for a configuration. What the configuration writes goes with its own temp folder. */
export async function vitestList(root: string, config: string): Promise<RunResult> {
  const temp = await mkdtemp(join(tmpdir(), "fx-mac-proof-"));
  try {
    return await run(process.execPath, [join(root, "node_modules", "vitest", "vitest.mjs"), "list", "--filesOnly", "-c", config], root, { TMPDIR: temp });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** The test files that Vitest lists for a configuration; throws when the run fails. */
export async function listedByVitest(root: string, config: string): Promise<string[]> {
  const result = await vitestList(root, config);
  if (result.code !== 0) throw new Error(`vitest list -c ${config} exits ${String(result.code)}: ${result.stdout}${result.stderr}`);
  return sortedLines(result.stdout);
}

async function textsUnder(root: string, folder: string): Promise<SourceText[]> {
  const files: SourceText[] = [];
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) files.push(...(await textsUnder(root, path)));
    else if (entry.isFile() && entry.name.endsWith(".ts")) files.push({ path, text: await readFile(join(root, path), "utf8") });
  }
  return files;
}

async function typeScriptFiles(root: string): Promise<SourceText[]> {
  return [...(await textsUnder(root, "packages")), ...(await textsUnder(root, "scripts"))];
}

async function signsOf(root: string): Promise<PlatformSigns> {
  const read = parseScopeTable(await readFile(join(root, SCOPE_TABLE_PATH), "utf8"));
  const signs = "table" in read ? read.table.platformTests : undefined;
  if (signs === undefined) throw new Error(`the table of ${root} has no valid signs`);
  return signs;
}

/** The computation of S-1 on the files and the signs of `root`. */
export async function computedOn(root: string): Promise<PlatformTests> {
  return platformTests(await typeScriptFiles(root), await signsOf(root));
}

export async function integrationTestsOf(root: string): Promise<string[]> {
  return (await typeScriptFiles(root)).map(({ path }) => path).filter((path) => INTEGRATION_TEST.test(path));
}

export async function recordedFiles(root: string): Promise<string[]> {
  return sortedLines(await readFile(join(root, RECORD), "utf8"));
}

/**
 * The check of the record: the files that the Mac would not run any more, when it runs `macFiles`. A file of the record that
 * is not at its path any more is looked for by its file name; when no integration test has this name, it was deleted.
 */
export async function lostFromMac(root: string, macFiles: readonly string[]): Promise<string[]> {
  const present = await integrationTestsOf(root);
  const wanted = (await recordedFiles(root)).flatMap((path) => (present.includes(path) ? [path] : present.filter((other) => basename(other) === basename(path))));
  return [...new Set(wanted)].filter((path) => !macFiles.includes(path)).sort();
}
