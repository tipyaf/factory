import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Finds the calls that download and run a package (npx, pnpm dlx, npm create, ...) of a package that is not a dependency
 * of the repository, in the files that run or hand out commands. Used by scripts/preflight.ts.
 */

export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

export interface NpxProblem {
  readonly code: string;
  readonly path: string;
  readonly line: number;
  readonly message: string;
}

/** The one file left out of the scan: its own text names the tools. */
const SELF = "scripts/npx-check.ts";

const CALL =
  /(^|[^A-Za-z0-9_./-])(npx|pnpx|bunx|bun +x|npm +exec|npm +x|pnpm +dlx|yarn +dlx|(?:npm|pnpm|yarn|bun) +create|npm +init)(?=[ \t]+["']?[A-Za-z0-9@$`-])/g;
const DOWNLOADERS = new Set(["pnpm dlx", "yarn dlx", "npm create", "pnpm create", "yarn create", "bun create", "npm init"]);
const SKIPPED_OPTIONS = new Set(["-y", "--yes", "--no", "--no-install", "-q", "--quiet"]);
const INIT_OPTIONS = new Set(["-y", "--yes"]);
const PINNED = /^(@[^/@]+\/[^@]+|[^@]+)@/;

/** A backslash at the end of a line joins it to the next; `lineAt` gives the original line of each character. */
function joinLines(text: string): { readonly joined: string; readonly lineAt: readonly number[] } {
  const chars: string[] = [];
  const lineAt: number[] = [];
  let line = 1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    lineAt.push(line);
    const breakLength = text[index + 1] === "\r" && text[index + 2] === "\n" ? 2 : text[index + 1] === "\n" ? 1 : 0;
    if (char === "\\" && breakLength > 0) {
      chars.push(" ");
      line += 1;
      index += breakLength;
    } else {
      chars.push(char);
      if (char === "\n") line += 1;
    }
  }
  return { joined: chars.join(""), lineAt };
}

function unquote(word: string): string {
  return word.replace(/^["']+/, "").replace(/["'].*$/, "");
}

/** The words of the call's arguments, up to the end of the line or the first `;`, `&`, `|` or `)`. */
function argumentsOf(joined: string, from: number): string[] {
  const newline = joined.indexOf("\n", from);
  const rest = joined.slice(from, newline < 0 ? joined.length : newline);
  const cut = rest.search(/[;&|)]/);
  return (cut < 0 ? rest : rest.slice(0, cut)).split(/\s+/).filter((word) => word !== "");
}

/** The packages an npx-like call runs: the `-p` values only when there are some, else the command word. */
function packagesOf(words: readonly string[]): string[] {
  const explicit: string[] = [];
  let command = "";
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    if (SKIPPED_OPTIONS.has(word)) continue;
    if (word === "-p" || word === "--package") {
      index += 1;
      explicit.push(unquote(words[index] ?? ""));
    } else if (word.startsWith("--package=")) {
      explicit.push(unquote(word.slice("--package=".length)));
    } else if (!word.startsWith("-")) {
      command = unquote(word);
      break;
    }
  }
  return (explicit.length > 0 ? explicit : [command]).filter((name) => name !== "");
}

/** True when `npm init` has a package word after its `-y` and `--yes` options. */
function initDownloads(words: readonly string[]): boolean {
  const word = words.find((candidate) => !INIT_OPTIONS.has(candidate));
  return word !== undefined && !word.startsWith("-");
}

function packageProblem(path: string, line: number, name: string, dependencies: ReadonlySet<string>): NpxProblem | undefined {
  const at = `${path}:${String(line)}: npx of ${name}`;
  if (/[$`]/.test(name)) return { code: "NPX_UNCHECKABLE", path, line, message: `${at} cannot be checked` };
  if (PINNED.test(name)) return { code: "NPX_PINNED", path, line, message: `${at} pins a version that may not be the installed one` };
  if (!dependencies.has(name)) return { code: "NPX_NOT_DEPENDENCY", path, line, message: `${at}, which is not a dependency of the repository` };
  return undefined;
}

function fileProblems(file: SourceFile, dependencies: ReadonlySet<string>): NpxProblem[] {
  const { joined, lineAt } = joinLines(file.text);
  const problems: NpxProblem[] = [];
  for (const match of joined.matchAll(CALL)) {
    const tool = (match[2] ?? "").replace(/ +/g, " ");
    const start = match.index + (match[1] ?? "").length;
    const line = lineAt[start] ?? 1;
    const words = argumentsOf(joined, start + (match[2] ?? "").length);
    if (DOWNLOADERS.has(tool)) {
      if (tool === "npm init" && !initDownloads(words)) continue;
      const message = `${file.path}:${String(line)}: ${tool} downloads a package; add it to devDependencies and use pnpm exec`;
      problems.push({ code: "NPX_DLX", path: file.path, line, message });
      continue;
    }
    for (const name of packagesOf(words)) {
      const problem = packageProblem(file.path, line, name, dependencies);
      if (problem !== undefined) problems.push(problem);
    }
  }
  return problems;
}

/** The problems of the npx-like calls in `files`; `dependencies` holds the dependency names and their command names. */
export function npxProblems(files: readonly SourceFile[], dependencies: ReadonlySet<string>): readonly NpxProblem[] {
  return files.filter((file) => file.path !== SELF).flatMap((file) => fileProblems(file, dependencies));
}

/** True when a tracked file runs or hands out commands. */
export function isScanned(path: string): boolean {
  if (path === SELF || path.split("/").includes("node_modules")) return false;
  const name = path.split("/").at(-1) ?? "";
  if (name.endsWith(".sh") || name === "package.json") return true;
  if (path.startsWith(".githooks/") || path.startsWith("box/")) return true;
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return true;
  if (/^packages\/kernel\/playbooks\/.+\.md$/.test(path)) return true;
  if (/^\.factory\/profiles\/[^/]+\.yaml$/.test(path)) return true;
  if (path === ".claude/settings.json") return true;
  if (/^scripts\/.+\.(ts|mjs|js)$/.test(path)) return !path.startsWith("scripts/test/");
  return /^packages\/[^/]+\/src\/.+\.ts$/.test(path);
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function parseObject(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function keysOf(value: unknown): string[] {
  return typeof value === "object" && value !== null ? Object.keys(value) : [];
}

/** The dependency names of the repository's manifests, with the command names of the installed ones. */
function readDependencies(root: string, manifests: readonly string[]): { names: Set<string>; problems: NpxProblem[] } {
  const names = new Set<string>();
  const problems: NpxProblem[] = [];
  const homes: string[] = [];
  for (const path of manifests) {
    const manifest = parseObject(readText(join(root, path)));
    if (manifest === undefined) {
      problems.push({ code: "NPX_PACKAGE_JSON", path, line: 0, message: `${path}: not a valid package.json` });
      continue;
    }
    homes.push(path.slice(0, -"package.json".length));
    for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const name of keysOf(manifest[field])) names.add(name);
    }
  }
  for (const name of [...names]) {
    for (const home of homes) {
      const installed = parseObject(readText(join(root, home, "node_modules", name, "package.json")));
      if (installed === undefined) continue;
      const bin = installed["bin"];
      if (typeof bin === "string") names.add(name);
      for (const command of typeof bin === "string" ? [] : keysOf(bin)) names.add(command);
    }
  }
  return { names, problems };
}

/** The problems of the tracked files of the repository at `root`; a failed file listing is one problem, not no problem. */
export function scanRepository(root: string): readonly NpxProblem[] {
  const listing = spawnSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (listing.status !== 0) {
    const stderr: string | undefined = (listing as { stderr?: string }).stderr;
    const reason = (stderr ?? "").split("\n")[0] ?? "";
    const detail = reason === "" && listing.error !== undefined ? listing.error.message : reason;
    return [{ code: "NPX_LIST_FAILED", path: "", line: 0, message: `git ls-files failed: ${detail}` }];
  }
  const tracked = listing.stdout.split("\0").filter((path) => path !== "");
  const manifests = tracked.filter((path) => path === "package.json" || /^packages\/[^/]+\/package\.json$/.test(path));
  const { names, problems } = readDependencies(root, manifests);
  const files: SourceFile[] = [];
  for (const path of tracked.filter(isScanned)) {
    const text = readText(join(root, path));
    if (text !== undefined) files.push({ path, text });
  }
  return [...problems, ...npxProblems(files, names)];
}
