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

/** The words that start a call: the run-only tools (`pnpx` and `pnx` are `pnpm dlx`), and the package managers whose subcommand words are read next. */
const TOOLS = ["npx", "pnpx", "pnx", "bunx"];
const ALWAYS_DOWNLOAD = new Set(["pnpx", "pnx"]);
const MANAGERS = ["npm", "pnpm", "pn", "yarn", "bun"];
/** A path before the tool word (`/usr/local/bin/npx`), a letter case (`NPX`), a quote after it, and an argument that is not an end of command. */
const CALL = new RegExp(
  `(^|[^A-Za-z0-9_.-])((?:[^\\s"'\`;&|()<>=]{0,200}/)?)(${[...TOOLS, ...MANAGERS].join("|")})(?:@[^\\s"'\`;&|()<>]*)?["']?(?=[ \\t]+(?:["']?[A-Za-z0-9@$\`{<>:%\\\\-]|&>))`,
  "gi",
);
/** A run-only tool that ends its command, after `xargs` or `parallel`: its package comes from the input. */
const BARE_XARGS = new RegExp(
  `(^|[^A-Za-z0-9_.-])(?:[^\\s"'\`;&|()<>=]{0,200}/)?(?:xargs|parallel)(?![A-Za-z0-9_.-])[^;&|\\n)]{0,500}?(?<![A-Za-z0-9_.-])(${TOOLS.join("|")})["']?[ \\t]*(?:$|[;&|)<>])`,
  "gim",
);
/** `xargs` or `parallel` in the same command as a tool word. */
const XARGS_BEFORE = /(^|[^A-Za-z0-9_.-])(?:[^\s]*\/)?(?:xargs|parallel)(?![A-Za-z0-9_.-])/i;
/**
 * The words that download whatever follows them, wherever they stand after the manager word (so a value option, an
 * unknown option or a redirection cannot hide them): npm's `exec` and `x` run a package (a dependency is allowed), its `init` and
 * `create` run `create-<word>`; the other managers' `dlx` and `create`. npm resolves every unique prefix of a command name
 * (`exe`, `inn`, `crea`: derived from the command list of npm 11.21.3), so the prefixes are listed.
 */
const NPM_EXEC = new Set(["exe", "exec", "x"]);
const NPM_INIT = new Set(["ini", "init", "inn", "inni", "innit"]);
const NPM_CREATE = new Set(["cr", "cre", "crea", "creat", "create"]);
const OTHER_DOWNLOADS = new Set(["dlx", "create"]);
const SKIPPED_OPTIONS = new Set(["-y", "--yes", "--no", "--no-install", "-q", "--quiet"]);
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
  return word.replace(/^[\\"']+/, "").replace(/["'].*$/, "");
}

/** A shell redirection with its file word: `2>&1`, `>&2`, `&>f`, `> f`, `2>>f`, `<f`, `<<<"x"`. It is not an argument. */
const REDIRECTION = /\d*[<>]&(?:\d+-?|-)|&>>?\s*[^\s;&|()<>]*|\d*(?:<<<|<<|>>|>\||>|<)\s*[^\s;&|()<>]*/g;

/** The words of the call's arguments, up to the end of the line or the first `;`, `&`, `|`, `)` or a backtick that closes a code span. */
function argumentsOf(joined: string, from: number): string[] {
  const newline = joined.indexOf("\n", from);
  const rest = joined.slice(from, newline < 0 ? joined.length : newline).replace(REDIRECTION, " ");
  const cut = rest.search(/[;&|)]|(?<=\S)`/);
  return (cut < 0 ? rest : rest.slice(0, cut)).split(/\s+/).filter((word) => word !== "");
}

/** `-p`, `--package` and their other spellings (`-p=x`, `--p=x`: npx strips the dashes and reads the key): a package option; the value is after `=` or in the next word. */
const PACKAGE_OPTION = /^-+(?:p|package)(=.*)?$/;
/** Flags that take no value and name no package. */
const KNOWN_FLAGS = new Set([...SKIPPED_OPTIONS, "--", "-h", "--help", "-v", "--version"]);

/** The `--package` values among `words`: they are packages of the call. Only the words before the command word are options of the tool. */
function packagesBefore(words: readonly string[]): string[] {
  const packages: string[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const match = PACKAGE_OPTION.exec(words[index] ?? "");
    if (match === null) continue;
    if (match[1] !== undefined) packages.push(unquote(match[1].slice(1)));
    else {
      index += 1;
      packages.push(unquote(words[index] ?? ""));
    }
  }
  return packages;
}

/**
 * The packages an npx-like call runs: the `-p` values given before the command word only when there are some (npx puts
 * `--` before the first positional argument, so what follows the command belongs to the command: `npx tsc -p tsconfig.json`),
 * else every word that can be the command. An option that is not a known flag and has no `=` may take the next word as its
 * value, so a word that follows one is a candidate and the words after it are read again: `npx --cache vitest cowsay` runs
 * `cowsay`, and `vitest` may be it too.
 */
function packagesOf(words: readonly string[], before: readonly string[] = []): string[] {
  const explicit: string[] = [...before];
  const candidates: string[] = [];
  let mayBeValue = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? "";
    const option = PACKAGE_OPTION.exec(word);
    if (KNOWN_FLAGS.has(word)) {
      mayBeValue = false;
    } else if (option !== null) {
      if (option[1] === undefined) {
        index += 1;
        explicit.push(unquote(words[index] ?? ""));
      } else explicit.push(unquote(option[1].slice(1)));
      mayBeValue = false;
    } else if (word.startsWith("-")) {
      mayBeValue = !word.includes("=");
    } else {
      candidates.push(unquote(word));
      if (!mayBeValue) break;
      mayBeValue = false;
    }
  }
  return (explicit.length > 0 ? explicit : candidates).filter((name) => name !== "");
}

/** The first of `words` that a manager reads as a subcommand that runs or fetches a package, with its position. */
function downloadWord(tool: string, words: readonly string[]): { readonly word: string; readonly index: number } | undefined {
  for (let index = 0; index < words.length; index += 1) {
    const word = unquote(words[index] ?? "").toLowerCase();
    const hit = tool === "npm" ? NPM_EXEC.has(word) || NPM_INIT.has(word) || NPM_CREATE.has(word) : tool === "bun" ? word === "x" || word === "create" : OTHER_DOWNLOADS.has(word);
    if (hit) return { word, index };
  }
  return undefined;
}

function packageProblem(path: string, line: number, name: string, dependencies: ReadonlySet<string>): NpxProblem | undefined {
  const at = `${path}:${String(line)}: npx of ${name}`;
  if (/[$`{}%]/.test(name)) return { code: "NPX_UNCHECKABLE", path, line, message: `${at} cannot be checked` };
  if (PINNED.test(name)) return { code: "NPX_PINNED", path, line, message: `${at} pins a version that may not be the installed one` };
  if (!dependencies.has(name)) return { code: "NPX_NOT_DEPENDENCY", path, line, message: `${at}, which is not a dependency of the repository` };
  return undefined;
}

function fileProblems(file: SourceFile, dependencies: ReadonlySet<string>): NpxProblem[] {
  const { joined, lineAt } = joinLines(file.text);
  const problems: NpxProblem[] = [];
  const handled = new Set<number>();
  const download = (line: number, tool: string): void => {
    problems.push({ code: "NPX_DLX", path: file.path, line, message: `${file.path}:${String(line)}: ${tool} downloads a package; add it to devDependencies and use pnpm exec` });
  };
  const fromInput = (line: number, what = "its input"): void => {
    problems.push({ code: "NPX_UNCHECKABLE", path: file.path, line, message: `${file.path}:${String(line)}: npx of ${what} cannot be checked` });
  };
  const check = (line: number, names: readonly string[]): void => {
    for (const name of names) {
      const problem = packageProblem(file.path, line, name, dependencies);
      if (problem !== undefined) problems.push(problem);
    }
  };
  /** The packages of a run-only call, or the one problem that they cannot be known: the input of `xargs` or `parallel` (`:::`), or arguments that name none. */
  const run = (line: number, names: readonly string[], words: readonly string[], piped: boolean, replace = ""): void => {
    if (names.some((name) => name.startsWith(":::"))) fromInput(line);
    else if (names.some((name) => replace !== "" && name === replace)) fromInput(line, replace);
    else if (names.length === 0 && (piped || words.some((word) => !KNOWN_FLAGS.has(word)))) fromInput(line, piped ? "its input" : "its arguments");
    else check(line, names);
  };
  /** `xargs` or `parallel` earlier in the same command: the package may come from the input. */
  const segmentBefore = (start: number): string => {
    const before = joined.slice(Math.max(joined.lastIndexOf("\n", start - 1) + 1, start - 4096), start);
    const separator = Math.max(...["\n", ";", "|", "&", "("].map((char) => before.lastIndexOf(char)));
    return before.slice(separator + 1);
  };
  const afterXargs = (start: number): boolean => XARGS_BEFORE.test(segmentBefore(start));
  /** The replacement token of `xargs -I <tok>`, `-I<tok>` or `--replace=<tok>`: a package equal to it comes from the input. */
  const replaceToken = (start: number): string => /(?:^|\s)(?:-I\s*|--replace=)(\S+)/.exec(segmentBefore(start))?.[1] ?? "";
  for (const match of joined.matchAll(CALL)) {
    const tool = (match[3] ?? "").toLowerCase();
    const start = match.index + (match[1] ?? "").length;
    const line = lineAt[start] ?? 1;
    const wordStart = start + (match[2] ?? "").length;
    handled.add(wordStart);
    const words = argumentsOf(joined, match.index + match[0].length);
    if (ALWAYS_DOWNLOAD.has(tool)) download(line, tool);
    else if (TOOLS.includes(tool)) run(line, packagesOf(words), words, afterXargs(start), replaceToken(start));
    else {
      const found = downloadWord(tool, words);
      if (found === undefined) continue;
      const rest = words.slice(found.index + 1);
      if (tool === "bun" ? found.word === "x" : tool === "npm" && NPM_EXEC.has(found.word)) run(line, packagesOf(rest, packagesBefore(words.slice(0, found.index))), rest, afterXargs(start), replaceToken(start));
      else if (tool === "npm" && NPM_INIT.has(found.word)) {
        if (rest.some((word) => !word.startsWith("-"))) download(line, `${tool} ${found.word}`);
        else if (afterXargs(start)) fromInput(line);
      } else download(line, `${tool} ${found.word}`);
    }
  }
  for (const match of joined.matchAll(BARE_XARGS)) {
    const name = match[2] ?? "";
    const wordStart = match.index + match[0].toLowerCase().lastIndexOf(name.toLowerCase());
    if (!handled.has(wordStart)) fromInput(lineAt[wordStart] ?? 1);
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
  const unreadable: NpxProblem[] = [];
  for (const path of tracked.filter(isScanned)) {
    const text = readText(join(root, path));
    if (text === undefined) unreadable.push({ code: "NPX_UNREADABLE", path, line: 0, message: `${path}: cannot be read` });
    else files.push({ path, text });
  }
  return [...problems, ...unreadable, ...npxProblems(files, names)];
}
