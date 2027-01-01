import { constants, lstatSync, readdirSync, readFileSync, type Stats } from "node:fs";
import { join } from "node:path";
import { batchBlobs } from "@factory/kernel/src/check/box-kernel.ts";
import { parseRequestFile, parseStacks, parseStoryFile, specRefusal, type SpecEntry, type UnreadReason } from "../rules/boundary.ts";
import type { RequestFacts } from "../rules/groups.ts";
import { treeEntryKind } from "../rules/sources.ts";
import { GIT_TIMEOUT_MS, readGit, treeRows } from "./git.ts";
import { pathLinks } from "./sources.ts";

const PROJECT_FILE = ".factory/project.yaml";
const STORY_FILE = /^(S-[1-9]\d*)\.md$/;
/** The most bytes that one `cat-file` gives: small objects can unpack to far more than the memory. */
const BATCH_BYTES = 64 * 1024 * 1024;

export interface FactsCheckout {
  readonly path: string;
  readonly mainCommit: string;
}

export type FactsRead =
  | { readonly facts: RequestFacts; readonly from: "main" | "working" }
  | { readonly reason: UnreadReason }
  | undefined;

/** The files of one checkout, at its main commit or in its working tree. An entry is undefined when absent. */
interface Tree {
  entry(path: string): SpecEntry | undefined;
  names(folder: string): readonly string[] | undefined;
  text(path: string): string | undefined;
}

interface Listed {
  readonly object: string;
  readonly entry: SpecEntry;
}

/** The paths of `folder` and of each folder above it, from the root. */
function pathsTo(folder: string): string[] {
  const names = folder.split("/");
  return names.map((_, index) => names.slice(0, index + 1).join("/"));
}

/** What the commit has of one request, its stories and the project file: one listing, by path; undefined when git fails. */
function listRequest({ path: root, mainCommit }: FactsCheckout, folder: string): ReadonlyMap<string, Listed> | undefined {
  // Each folder on the way is named too, so that a link in its place is listed.
  const run = readGit(root, ["ls-tree", "-l", "-t", "-z", mainCommit, "--", ...pathsTo(folder), `${folder}/stories/`]);
  if (run.status !== 0) return undefined;
  return new Map(
    treeRows(run.stdout).map(({ words: [mode = "", type = "", object = "", size = ""], path }) => [
      path,
      { object, entry: { kind: treeEntryKind(mode, type), size: Number(size) || 0 } },
    ]),
  );
}

function commitTree(checkout: FactsCheckout, folder: string): Tree {
  let listing: { readonly rows: ReadonlyMap<string, Listed> | undefined } | undefined;
  const rows = () => (listing ??= { rows: listRequest(checkout, folder) }).rows;
  const names = (parent: string) => {
    const listed = rows();
    if (listed === undefined) return undefined;
    const inside = [...listed.keys()].filter((path) => path.startsWith(`${parent}/`)).map((path) => path.slice(parent.length + 1));
    return inside.filter((name) => !name.includes("/"));
  };
  let texts: ReadonlyMap<string, string> = new Map();
  /** The texts of `path` and of the files read after it, up to the size of one batch. */
  const readFrom = (path: string): ReadonlyMap<string, string> => {
    const stories = (names(`${folder}/stories`) ?? []).filter((name) => STORY_FILE.test(name)).map((name) => `${folder}/stories/${name}`);
    const order = [`${folder}/request.md`, ...stories, PROJECT_FILE];
    const batch: { readonly path: string; readonly object: string }[] = [];
    let bytes = 0;
    for (const next of order.slice(order.indexOf(path))) {
      const listed = rows()?.get(next);
      if (listed === undefined || listed.entry.kind === "unreadable" || specRefusal(listed.entry, "file") !== null) continue;
      bytes += listed.entry.size;
      if (batch.length > 0 && bytes > BATCH_BYTES) break;
      batch.push({ path: next, object: listed.object });
    }
    const objects = batch.map(({ object }) => object);
    const run = readGit(checkout.path, ["cat-file", "--batch"], GIT_TIMEOUT_MS, objects.map((object) => `${object}\n`).join(""));
    const blobs = run.status === 0 ? batchBlobs(run.stdout, objects) : undefined;
    return new Map(batch.flatMap(({ path: read, object }) => {
      const blob = blobs?.get(object);
      return blob === undefined ? [] : [[read, blob.toString()] as const];
    }));
  };
  return {
    entry: (path) => (rows() === undefined ? { kind: "unreadable" } : rows()?.get(path)?.entry),
    names,
    text: (path) => {
      if (!texts.has(path)) texts = readFrom(path);
      return texts.get(path);
    },
  };
}

function kindOf(stats: Stats): "file" | "folder" | "link" | "other" {
  if (stats.isSymbolicLink()) return "link";
  if (stats.isFile()) return "file";
  return stats.isDirectory() ? "folder" : "other";
}

function workingTree({ path: root }: FactsCheckout): Tree {
  const attempt = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };
  return {
    entry: (path) => {
      try {
        const stats = lstatSync(join(root, path));
        return { kind: kindOf(stats), size: stats.size };
      } catch (error) {
        const code = error instanceof Error && "code" in error ? error.code : undefined;
        return code === "ENOENT" || code === "ENOTDIR" ? undefined : { kind: "unreadable" };
      }
    },
    names: (folder) => attempt(() => readdirSync(join(root, folder))),
    text: (path) => attempt(() => readFileSync(join(root, path), { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW })),
  };
}

/** Whether the tree has the folder of the request; a link or a failed read on the way is a reason. */
function findFolder(tree: Tree, folder: string): boolean | UnreadReason {
  for (const path of pathsTo(folder)) {
    const entry = tree.entry(path);
    if (entry === undefined) return false;
    const reason = specRefusal(entry, "folder");
    if (reason !== null) return reason;
  }
  return true;
}

/** A file read and parsed; undefined when there is none. */
function readSpec<T>(tree: Tree, path: string, parse: (text: string) => T | null): { readonly value: T } | { readonly reason: UnreadReason } | undefined {
  const entry = tree.entry(path);
  if (entry === undefined) return undefined;
  const reason = specRefusal(entry, "file");
  if (reason !== null) return { reason };
  const text = tree.text(path);
  if (text === undefined) return { reason: "unreadable" };
  const value = parse(text);
  return value === null ? { reason: "invalid" } : { value };
}

function readStories(tree: Tree, folder: string): { readonly stories: RequestFacts["stories"] } | { readonly reason: UnreadReason } {
  const entry = tree.entry(folder);
  if (entry === undefined) return { stories: [] };
  const refused = specRefusal(entry, "folder");
  if (refused !== null) return { reason: refused };
  const names = tree.names(folder);
  if (names === undefined) return { reason: "unreadable" };
  const stories: RequestFacts["stories"][number][] = [];
  for (const name of names) {
    const id = STORY_FILE.exec(name)?.[1];
    if (id === undefined) continue;
    const story = readSpec(tree, `${folder}/${name}`, parseStoryFile);
    if (story === undefined) return { reason: "unreadable" };
    if ("reason" in story) return story;
    stories.push({ id, ...story.value });
  }
  return { stories };
}

function readFolder(tree: Tree, main: Tree, folder: string, project: string, request: string): { readonly facts: RequestFacts } | { readonly reason: UnreadReason } {
  const head = readSpec(tree, `${folder}/request.md`, parseRequestFile);
  if (head !== undefined && "reason" in head) return head;
  const stories = readStories(tree, `${folder}/stories`);
  if ("reason" in stories) return stories;
  const stacks = readSpec(main, PROJECT_FILE, parseStacks);
  if (stacks !== undefined && "reason" in stacks) return stacks;
  const fields = head?.value ?? { type: null, components: [] };
  return { facts: { project, request, ...fields, stacks: stacks?.value ?? {}, stories: stories.stories } };
}

/** The facts of a request from the checkouts of its project, in the order of the list: every main commit first. */
export function readFacts(checkouts: readonly FactsCheckout[], project: string, request: string): FactsRead {
  const folder = `.factory/requests/${request}`;
  const sources = checkouts.map((checkout) => ({ checkout, main: commitTree(checkout, folder) }));
  for (const from of ["main", "working"] as const) {
    for (const { checkout, main } of sources) {
      // Git and the file system would both follow a link to a folder that is not listed.
      if (pathLinks(checkout.path).length > 0) return { reason: "link" };
      const tree = from === "main" ? main : workingTree(checkout);
      const found = findFolder(tree, folder);
      if (found === false) continue;
      if (found !== true) return { reason: found };
      const read = readFolder(tree, main, folder, project, request);
      return "reason" in read ? read : { ...read, from };
    }
  }
  return undefined;
}

/** Those of these stories that no listed checkout has, in a request whose facts are read. */
export function missingStories(checkouts: readonly FactsCheckout[], project: string, request: string, stories: readonly string[]): string[] {
  const read = readFacts(checkouts, project, request);
  if (read === undefined || "reason" in read || checkouts.some(({ path }) => pathLinks(path).length > 0)) return [];
  const folder = `.factory/requests/${request}/stories`;
  // lstat follows a link in a folder of the path, so each folder is checked: a tree that hides its stories drops none.
  const trees = checkouts
    .flatMap((checkout) => [commitTree(checkout, `.factory/requests/${request}`), workingTree(checkout)])
    .map((tree) => ({ tree, found: findFolder(tree, folder) }));
  return stories.filter((story) => trees.every(({ tree, found }) => found === false || (found === true && tree.entry(`${folder}/${story}.md`) === undefined)));
}
