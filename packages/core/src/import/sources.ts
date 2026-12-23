import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { SECRET_ALLOW_FILE } from "@factory/kernel/src/check/secrets.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { parseCheckoutList, parseProject, RECORD_KINDS, refState, type RecordKind } from "../rules/boundary.ts";
import { holdsSecret, mainPath, type Checkout, type Origin } from "../rules/copy.ts";
import { checkoutProblems, treeEntryKind, type CheckoutFacts, type StateEntry } from "../rules/sources.ts";
import { readGit } from "./git.ts";

const LIST_FILE = "checkouts.yaml";
const PROJECT_FILE = ".factory/project.yaml";
const STATE_FOLDER = ".factory/state";

export interface ReadFile {
  readonly origin: Origin;
  readonly kind: RecordKind;
  readonly path: string;
  readonly bytes: Buffer;
}

export interface ReadCheckout {
  readonly path: string;
  /** Undefined when the main commit or its project file cannot be read. */
  readonly checkout: Checkout | undefined;
  /** Known also when the project file at main is refused. */
  readonly mainCommit: string | undefined;
  readonly mainBranch: string | undefined;
  readonly allow: string | undefined;
  readonly files: readonly ReadFile[];
  readonly problems: readonly Problem[];
}

type Found = { readonly state: "read"; readonly bytes: Buffer } | { readonly state: "absent" } | { readonly state: "unreadable"; readonly path: string };

function problem(code: string, message: string, path: string): Problem {
  return { code, message, line: 1, path };
}

function unreadable(path: string): Problem {
  return problem("SOURCE_UNREADABLE", `${path} cannot be read whole`, path);
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

export function readList(folder: string): { readonly paths: readonly string[] } | { readonly problems: readonly Problem[] } {
  const path = join(folder, LIST_FILE);
  let text: string;
  try {
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) return { problems: [problem("SOURCE_LINK", `${path} is a symbolic link`, path)] };
    if (!stats.isFile()) return { problems: [unreadable(path)] };
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { problems: [problem("LIST_MISSING", `there is no list at ${path}`, path)] };
    return { problems: [unreadable(path)] };
  }
  const parsed = parseCheckoutList(text);
  return parsed.ok ? { paths: parsed.paths } : { problems: parsed.problems.map((found) => ({ ...found, path })) };
}

/** A file of the working folder, found by the file system: it can ignore the case that a listing shows. */
function readWorking(root: string, file: string): Found {
  let path = root;
  try {
    for (const name of file.split("/")) {
      if (!readdirSync(path).includes(name) && !existsSync(join(path, name))) return { state: "absent" };
      path = join(path, name);
    }
    if (!statSync(path).isFile()) return { state: "unreadable", path };
    return { state: "read", bytes: readFileSync(path) };
  } catch (error) {
    return path === root && errorCode(error) === "ENOENT" ? { state: "absent" } : { state: "unreadable", path };
  }
}

interface Entry {
  readonly mode: string;
  readonly type: string;
  readonly object: string;
}

/** What `ls-tree` lists for a path of a commit, or undefined when git fails. */
function listCommit(root: string, commit: string, path: string): Map<string, Entry> | undefined {
  const output = readGit(root, ["ls-tree", "-z", commit, "--", path]);
  if (output.status !== 0) return undefined;
  return new Map(
    output.stdout
      .toString()
      .split("\0")
      .filter((row) => row !== "")
      .map((row) => {
        const tab = row.indexOf("\t");
        const [mode = "", type = "", object = ""] = row.slice(0, tab).split(" ");
        return [row.slice(tab + 1), { mode, type, object }];
      }),
  );
}

function readBlob(root: string, entry: Entry, path: string): Found {
  const run = entry.type === "blob" ? readGit(root, ["cat-file", "blob", entry.object]) : undefined;
  return run?.status === 0 ? { state: "read", bytes: run.stdout } : { state: "unreadable", path };
}

function readCommitted(root: string, commit: string, mainBranch: string, file: string): Found {
  const path = mainPath(root, mainBranch, file);
  const listed = listCommit(root, commit, file);
  if (listed === undefined) return { state: "unreadable", path };
  const entry = listed.get(file);
  return entry === undefined ? { state: "absent" } : readBlob(root, entry, path);
}

function workingFiles(root: string): { files: ReadFile[]; problems: Problem[] } {
  const files: ReadFile[] = [];
  const problems: Problem[] = [];
  for (const kind of RECORD_KINDS) {
    const file = `${STATE_FOLDER}/${kind}.jsonl`;
    const found = readWorking(root, file);
    if (found.state === "read") files.push({ origin: "checkout", kind, path: join(root, file), bytes: found.bytes });
    // A folder that cannot be listed fails for every kind: it is reported once.
    if (found.state === "unreadable" && !problems.some((known) => known.path === found.path)) problems.push(unreadable(found.path));
  }
  return { files, problems };
}

function committedFiles(root: string, commit: string, mainBranch: string): { files: ReadFile[]; problems: Problem[] } {
  const files: ReadFile[] = [];
  const problems: Problem[] = [];
  const folderPath = mainPath(root, mainBranch, STATE_FOLDER);
  const folder = listCommit(root, commit, STATE_FOLDER);
  const type = folder?.get(STATE_FOLDER)?.type;
  if (folder === undefined || (type !== undefined && type !== "tree")) return { files, problems: [unreadable(folderPath)] };
  if (type === undefined) return { files, problems };
  const entries = listCommit(root, commit, `${STATE_FOLDER}/`);
  if (entries === undefined) return { files, problems: [unreadable(folderPath)] };
  for (const kind of RECORD_KINDS) {
    const file = `${STATE_FOLDER}/${kind}.jsonl`;
    const entry = entries.get(file);
    if (entry === undefined) continue;
    const path = mainPath(root, mainBranch, file);
    const found = readBlob(root, entry, path);
    if (found.state === "read") files.push({ origin: "main", kind, path, bytes: found.bytes });
    else problems.push(unreadable(path));
  }
  return { files, problems };
}

interface Main {
  /** The commit of the main branch, also when its project file cannot be taken. */
  readonly commit: string | undefined;
  readonly checkout: Checkout | undefined;
  readonly problems: readonly Problem[];
}

/** Finds the main commit and its project; it reads no record file. */
function resolveMain(root: string, mainBranch: string): Main {
  const failed = (problems: readonly Problem[], commit?: string): Main => ({ commit, checkout: undefined, problems });
  const missing = (what: string, commit?: string): Main => failed([problem("MAIN_UNREADABLE", `${root}: ${what} origin/${mainBranch}`, root)], commit);
  const ref = `refs/remotes/origin/${mainBranch}`;
  const shown = readGit(root, ["show-ref", "--verify", "--hash", ref]);
  if (shown.status !== 0) {
    // Only `--quiet` tells a missing ref from an error of git, by its exit status.
    const state = refState(readGit(root, ["show-ref", "--verify", "--quiet", ref]).status);
    return state === "absent" ? missing("there is no commit at") : failed([unreadable(root)]);
  }
  const commit = shown.stdout.toString().trim();

  const projectPath = mainPath(root, mainBranch, PROJECT_FILE);
  const projectFile = readCommitted(root, commit, mainBranch, PROJECT_FILE);
  if (projectFile.state === "absent") return missing("there is no project file at", commit);
  if (projectFile.state === "unreadable") return failed([unreadable(projectFile.path)], commit);
  const project = parseProject(projectFile.bytes.toString());
  if (!project.ok) return failed(project.problems.map((found) => ({ ...found, path: projectPath })), commit);
  if (project.mainBranch !== mainBranch) {
    return failed([problem("MAIN_BRANCH_MISMATCH", `${root}: origin/${mainBranch} names another main branch`, projectPath)], commit);
  }
  return { commit, checkout: { path: root, project: project.id, mainBranch, mainCommit: commit }, problems: [] };
}

interface Committed {
  readonly allow: string | undefined;
  readonly files: readonly ReadFile[];
  readonly problems: readonly Problem[];
}

function readMain(root: string, { mainBranch, mainCommit }: Checkout): Committed {
  const { files, problems } = committedFiles(root, mainCommit, mainBranch);
  const allowFile = readCommitted(root, mainCommit, mainBranch, SECRET_ALLOW_FILE);
  return {
    allow: allowFile.state === "read" ? allowFile.bytes.toString() : undefined,
    files,
    problems: allowFile.state === "unreadable" ? [...problems, unreadable(allowFile.path)] : problems,
  };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function diskLinks(root: string): string[] {
  const names = root.split(sep);
  const parts = names.slice(1).map((_, index) => names.slice(0, index + 2).join(sep));
  const inside = [".factory", PROJECT_FILE, STATE_FOLDER].map((file) => join(root, file));
  return [...parts, ...inside].filter(isLink);
}

/** A folder that cannot be listed gives no entry: reading its record files reports it. */
function diskEntries(root: string): StateEntry[] {
  try {
    return readdirSync(join(root, STATE_FOLDER), { withFileTypes: true }).map((entry): StateEntry => {
      const kind = entry.isSymbolicLink() ? "link" : entry.isFile() ? "file" : entry.isDirectory() ? "folder" : "other";
      return { origin: "checkout", name: entry.name, kind };
    });
  } catch {
    return [];
  }
}

interface Shape {
  readonly links: readonly string[];
  readonly entries: readonly StateEntry[];
  /** A listing that fails is not an empty one. */
  readonly problems: readonly Problem[];
}

const NO_SHAPE: Shape = { links: [], entries: [], problems: [] };

function committedShape(root: string, main: Main, mainBranch: string): Shape {
  const { commit } = main;
  if (commit === undefined) return NO_SHAPE;
  const listings: unknown[] = [];
  const list = (path: string) => {
    const listed = listCommit(root, commit, path);
    listings.push(listed);
    return listed;
  };
  const links = [".factory", STATE_FOLDER]
    .filter((file) => {
      const entry = list(file)?.get(file);
      return entry !== undefined && treeEntryKind(entry.mode, entry.type) === "link";
    })
    .map((file) => mainPath(root, mainBranch, file));
  const prefix = `${STATE_FOLDER}/`;
  const entries = [...(list(prefix) ?? [])].map(
    ([path, { mode, type }]): StateEntry => ({ origin: "main", name: path.slice(prefix.length), kind: treeEntryKind(mode, type) }),
  );
  return { links, entries, problems: listings.includes(undefined) ? [unreadable(mainPath(root, mainBranch, STATE_FOLDER))] : [] };
}

function gitPlace(root: string): Pick<CheckoutFacts, "topLevel" | "gitDir" | "commonDir"> {
  const run = readGit(root, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"]);
  const [topLevel = null, gitDir = null, commonDir = null] = run.status === 0 ? run.stdout.toString().split("\n") : [];
  return { topLevel, gitDir, commonDir };
}

function readFacts(root: string, committed: Shape): CheckoutFacts {
  return {
    path: root,
    exists: isDirectory(root),
    links: [...diskLinks(root), ...committed.links],
    ...gitPlace(root),
    entries: [...diskEntries(root), ...committed.entries],
  };
}

function workingMainBranch(root: string): { readonly mainBranch: string } | { readonly problems: readonly Problem[] } {
  const path = join(root, PROJECT_FILE);
  const found = readWorking(root, PROJECT_FILE);
  if (found.state === "unreadable") return { problems: [unreadable(found.path)] };
  if (found.state === "absent") return { problems: [problem("PROJECT_ID_INVALID", `there is no ${path}`, path)] };
  const project = parseProject(found.bytes.toString());
  if (!project.ok) return { problems: project.problems.map((item) => ({ ...item, path })) };
  if (holdsSecret(project.mainBranch, process.env)) {
    return { problems: [problem("MAIN_UNREADABLE", `${root}: the name of the main branch holds a secret`, path)] };
  }
  return { mainBranch: project.mainBranch };
}

export function readCheckout(root: string): ReadCheckout {
  const named = workingMainBranch(root);
  const mainBranch = "problems" in named ? undefined : named.mainBranch;
  const main = mainBranch === undefined ? undefined : resolveMain(root, mainBranch);
  const shape = main === undefined || mainBranch === undefined ? NO_SHAPE : committedShape(root, main, mainBranch);
  const refused = [...checkoutProblems(readFacts(root, shape), existsSync(join(root, ".git"))), ...shape.problems];
  const read = { path: root, checkout: main?.checkout, mainCommit: main?.commit, mainBranch, allow: undefined, files: [], problems: refused };
  if (refused.length > 0) return read;
  const working = workingFiles(root);
  if ("problems" in named) return { ...read, files: working.files, problems: [...named.problems, ...working.problems] };
  const committed = main?.checkout === undefined ? undefined : readMain(root, main.checkout);
  return {
    ...read,
    allow: committed?.allow,
    files: [...working.files, ...(committed?.files ?? [])],
    problems: [...working.problems, ...(main?.problems ?? []), ...(committed?.problems ?? [])],
  };
}
