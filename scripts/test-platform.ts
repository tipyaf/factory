/**
 * Which integration test files need macOS (scripts/macos-integration-tests.txt) and the rules that keep the list right.
 * CI runs the files outside the list on Linux for every pull request of code (a pull request of documents runs less:
 * docs/kernel/code-quality.md). The files in the list run on macOS locally before a merge of code (`pnpm test:macos`), and
 * by hand in macos.yml, so each file belongs to exactly one of the two sets, but for the few that
 * vitest.integration.macos.config.ts names beside the list: these run on both.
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

export interface Wrapper {
  name: string;
  module: string;
}

const EXPORTED_FUNCTION =
  /^(export (?:async )?function |export const )(\w+)(?=(?:<[^\n]*?>)?\s*\(|\s*(?::[^\n]*?)?=\s*(?:async\s*)?(?:<[^\n>]*>\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=\n]*)?=>)/gm;
const BODY_END = /\n(?:(?:export|function|async function|const|let|class|interface|type)\b|\/\*\*)/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Exported functions of a module with their bodies, from just after the name to the line before the next top-level item. */
function exportedBodies(text: string): { name: string; body: string }[] {
  const found: { name: string; body: string }[] = [];
  for (const match of text.matchAll(EXPORTED_FUNCTION)) {
    const name = match[2] ?? "";
    const start = match.index + (match[1] ?? "").length + name.length;
    const rest = text.slice(start);
    const end = BODY_END.exec(rest);
    found.push({ name, body: end ? rest.slice(0, end.index) : rest });
  }
  return found;
}

/** The exported functions of the support modules that call withStoryRepo(, directly or through another wrapper, by name. */
export function wrapperNames(modules: Readonly<Record<string, string>>): Wrapper[] {
  const candidates = Object.entries(modules).flatMap(([module, text]) =>
    exportedBodies(text)
      .filter((fn) => fn.name !== "withStoryRepo")
      .map((fn) => ({ ...fn, module })),
  );
  const wrappers = new Map<string, Wrapper>();
  const calls = (body: string, name: string): boolean => new RegExp(`\\b${escapeRegExp(name)}\\(`).test(body);
  for (let grew = true; grew; ) {
    grew = false;
    for (const fn of candidates) {
      if (wrappers.has(fn.name)) continue;
      const names = ["withStoryRepo", ...wrappers.keys()];
      if (names.some((name) => calls(fn.body, name))) {
        wrappers.set(fn.name, { name: fn.name, module: fn.module });
        grew = true;
      }
    }
  }
  return [...wrappers.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** What is wrong with the list: an unknown, duplicate or unsorted entry, or a macOS-only test left out of it. */
export function platformProblems(
  files: readonly string[],
  list: readonly string[],
  read: (file: string) => string,
  wrappers: readonly Wrapper[] = [],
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
    if (marker) {
      problems.push(`needs macOS (${marker.source}) but is not in ${MACOS_LIST_FILE}: ${file}`);
      continue;
    }
    const wrapper = [...wrappers]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .find((candidate) => text.includes(`${candidate.name}(`));
    if (wrapper) {
      problems.push(
        `needs macOS (${wrapper.name}( from ${wrapper.module}) but is not in ${MACOS_LIST_FILE}: ${file}`,
      );
    }
  }
  return problems;
}
