/**
 * Which integration test files need macOS (scripts/macos-integration-tests.txt) and the rules that keep the list right.
 * CI runs the files outside the list on Linux for every pull request and the files in the list on macOS after merge,
 * every night and on demand, so each file runs in exactly one of the two sets.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const MACOS_LIST_FILE = "scripts/macos-integration-tests.txt";

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set(["node_modules", ".git", "reports", ".stryker-tmp"]);

/** Text that only works on macOS: a test file holding one of these must be in the list. */
export const MACOS_MARKERS: readonly RegExp[] = [
  /sandbox-exec/,
  /\/private\/tmp/,
  /pinnedClaude/,
  /DARWIN_USER_TEMP_DIR/,
  /ENGINE_SANDBOX_UNAVAILABLE/,
  /withStoryRepo\(/,
  /withRunRepo\(/, // calls withStoryRepo (test/support)
  /withWorldRepo\(/, // calls withStoryRepo (test/support)
  /"gate", "specs"/,
];

/** A file that branches on the platform itself runs on both and needs no place in the list. */
const PLATFORM_BRANCH = /expectPlatformRefusal\(|\b(?:skipIf|runIf)\(\s*process\.platform/;

export function parseMacosList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

export function readMacosList(root: string): string[] {
  return parseMacosList(readFileSync(join(root, MACOS_LIST_FILE), "utf8"));
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

/** Every integration test file (the include of vitest.integration.config.ts), repository-relative, sorted. */
export function integrationTestFiles(root: string): string[] {
  const files: string[] = [];
  for (const top of ["packages", "scripts"]) {
    for (const file of walk(join(root, top))) {
      const rel = relative(root, file).split(sep).join("/");
      const parts = rel.split("/");
      if (TEST_FILE.test(rel) && parts.includes("integration") && parts.includes("test")) files.push(rel);
    }
  }
  return files.sort();
}

/** What is wrong with the list: an unknown, duplicate or unsorted entry, or a macOS-only test left out of it. */
export function platformProblems(
  files: readonly string[],
  list: readonly string[],
  read: (file: string) => string,
): string[] {
  const problems: string[] = [];
  const known = new Set(files);
  const seen = new Set<string>();
  for (const entry of list) {
    if (!known.has(entry)) problems.push(`${MACOS_LIST_FILE}: not an integration test file: ${entry}`);
    if (seen.has(entry)) problems.push(`${MACOS_LIST_FILE}: listed twice: ${entry}`);
    seen.add(entry);
  }
  if (list.join("\n") !== [...list].sort().join("\n")) problems.push(`${MACOS_LIST_FILE}: entries must be sorted`);
  for (const file of files) {
    if (seen.has(file)) continue;
    const text = read(file);
    if (PLATFORM_BRANCH.test(text)) continue;
    const marker = MACOS_MARKERS.find((pattern) => pattern.test(text));
    if (marker) problems.push(`needs macOS (${marker.source}) but is not in ${MACOS_LIST_FILE}: ${file}`);
  }
  return problems;
}
