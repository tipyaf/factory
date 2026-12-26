import { constants, lstatSync, readdirSync, readFileSync, type Stats } from "node:fs";
import { join } from "node:path";
import { parseRequestFile, parseStacks, parseStoryFile, specRefusal, type SpecEntry, type UnreadReason } from "../rules/boundary.ts";
import type { RequestFacts } from "../rules/groups.ts";
import { treeEntryKind } from "../rules/sources.ts";
import { readGit, treeRows } from "./git.ts";
import { pathLinks } from "./sources.ts";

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
  readonly path: string;
  readonly object: string;
  readonly entry: SpecEntry;
}

function commitTree({ path: root, mainCommit }: FactsCheckout): Tree {
  const list = (path: string): Listed[] | undefined => {
    const run = readGit(root, ["ls-tree", "-l", "-z", mainCommit, "--", path]);
    if (run.status !== 0) return undefined;
    return treeRows(run.stdout).map(({ words: [mode = "", type = "", object = "", size = ""], path: found }) => ({
      path: found,
      object,
      entry: { kind: treeEntryKind(mode, type), size: Number(size) || 0 },
    }));
  };
  const find = (path: string) => list(path)?.find((listed) => listed.path === path);
  return {
    entry: (path) => {
      const listed = list(path);
      return listed === undefined ? { kind: "unreadable" } : listed.find((found) => found.path === path)?.entry;
    },
    names: (folder) => list(`${folder}/`)?.map((listed) => listed.path.slice(folder.length + 1)),
    text: (path) => {
      const object = find(path)?.object;
      const run = object === undefined ? undefined : readGit(root, ["cat-file", "blob", object]);
      return run?.status === 0 ? run.stdout.toString() : undefined;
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
  const names = folder.split("/");
  for (let depth = 1; depth <= names.length; depth += 1) {
    const entry = tree.entry(names.slice(0, depth).join("/"));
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
    const id = /^(S-[1-9]\d*)\.md$/.exec(name)?.[1];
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
  const stacks = readSpec(main, ".factory/project.yaml", parseStacks);
  if (stacks !== undefined && "reason" in stacks) return stacks;
  const fields = head?.value ?? { type: null, components: [] };
  return { facts: { project, request, ...fields, stacks: stacks?.value ?? {}, stories: stories.stories } };
}

/** The facts of a request from the checkouts of its project, in the order of the list: every main commit first. */
export function readFacts(checkouts: readonly FactsCheckout[], project: string, request: string): FactsRead {
  const folder = `.factory/requests/${request}`;
  for (const [from, treeOf] of [["main", commitTree], ["working", workingTree]] as const) {
    for (const checkout of checkouts) {
      // Git and the file system would both follow a link to a folder that is not listed.
      if (pathLinks(checkout.path).length > 0) return { reason: "link" };
      const tree = treeOf(checkout);
      const found = findFolder(tree, folder);
      if (found === false) continue;
      if (found !== true) return { reason: found };
      const read = readFolder(tree, commitTree(checkout), folder, project, request);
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
    .flatMap((checkout) => [commitTree(checkout), workingTree(checkout)])
    .map((tree) => ({ tree, found: findFolder(tree, folder) }));
  return stories.filter((story) => trees.every(({ tree, found }) => found === false || (found === true && tree.entry(`${folder}/${story}.md`) === undefined)));
}
