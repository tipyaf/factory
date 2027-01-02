/**
 * Which integration test files need macOS: the computation of packages/kernel/src/check/platform-tests.ts, on the files of
 * the tree and the signs of .factory/check-scope.yaml, made each time it is asked. CI runs the other files on Linux for every
 * pull request of code (a pull request of documents runs less: docs/kernel/code-quality.md). The files that need macOS run
 * there locally before a merge of code (`pnpm test:macos`), and by hand in macos.yml.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseScopeTable, SCOPE_TABLE_PATH } from "../packages/kernel/src/check/check-scope.ts";
import { DELETED_LIST, platformFaults, platformTests, type PlatformReader, type PlatformSigns, type SourceText } from "../packages/kernel/src/check/platform-tests.ts";
import type { Problem } from "../packages/kernel/src/spec/read.ts";

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set(["node_modules", ".git", "reports", ".stryker-tmp"]);

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

/** Every file under packages/ and scripts/, repository-relative, sorted. */
function treeFiles(root: string): string[] {
  const files: string[] = [];
  for (const top of ["packages", "scripts"]) {
    if (!existsSync(join(root, top))) continue;
    for (const file of walk(join(root, top))) files.push(relative(root, file).split(sep).join("/"));
  }
  return files.sort();
}

/** Every integration test file (the include of vitest.integration.config.ts), repository-relative, sorted. */
export function integrationTestFiles(root: string): string[] {
  return treeFiles(root).filter((path) => {
    const parts = path.split("/");
    return TEST_FILE.test(path) && parts.includes("integration") && parts.includes("test");
  });
}

/** The signs of the table, or what is wrong with a table that is there. */
function signsOf(root: string): { readonly signs?: PlatformSigns | undefined; readonly refused?: readonly Problem[] } {
  const path = join(root, SCOPE_TABLE_PATH);
  if (!existsSync(path)) return {};
  const read = parseScopeTable(readFileSync(path, "utf8"));
  if ("table" in read) return { signs: read.table.platformTests };
  return { refused: read.problems.map((found) => ({ ...found, path: SCOPE_TABLE_PATH })) };
}

export interface MacosTests {
  /** What stops the reader, one line each. */
  readonly faults: readonly string[];
  /** The integration tests that need macOS; none when there is a fault, so nobody works on a part of them. */
  readonly tests: readonly string[];
  /** The integration tests for both systems; none when there is a fault. */
  readonly both: readonly string[];
}

export function macosTests(root: string, reader: PlatformReader): MacosTests {
  const files: SourceText[] = treeFiles(root)
    // The deleted list is read with the sources, so that the guard sees it when it is there again.
    .filter((path) => SOURCE_FILE.test(path) || path === DELETED_LIST)
    .map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));
  const { signs, refused } = signsOf(root);
  const faults = platformFaults(reader, files, signs, refused).map(({ path, line, message }) => (path === undefined ? message : `${path}:${String(line)}: ${message}`));
  const computed = faults.length > 0 || signs === undefined ? undefined : platformTests(files, signs);
  const paths = (group: "tests" | "both"): string[] => computed?.[group].map(({ path }) => path) ?? [];
  return { faults, tests: paths("tests"), both: paths("both") };
}

/** The groups, for a configuration of Vitest: it throws on a fault, so no test runs. */
function testsOfConfig(root: string): MacosTests {
  const computed = macosTests(root, "vitest");
  if (computed.faults.length > 0) throw new Error(`the integration tests that need macOS cannot be told:\n${computed.faults.join("\n")}`);
  return computed;
}

/** The files that need macOS: the Linux configuration leaves them out. */
export function macosTestsOfConfig(root: string): string[] {
  return [...testsOfConfig(root).tests];
}

/** The files that the proof on the Mac runs: those that need macOS and those for both systems. */
export function macProofOfConfig(root: string): string[] {
  const { tests, both } = testsOfConfig(root);
  return [...tests, ...both];
}
