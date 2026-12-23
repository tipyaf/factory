import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { RECORD_KINDS } from "./boundary.ts";
import type { Origin } from "./copy.ts";

export type EntryKind = "file" | "folder" | "link" | "other";

export interface StateEntry {
  readonly origin: Origin;
  readonly name: string;
  readonly kind: EntryKind;
}

export interface CheckoutFacts {
  readonly path: string;
  readonly exists: boolean;
  /** The parts of the checkout that are symbolic links, on disk or in the main commit. */
  readonly links: readonly string[];
  readonly topLevel: string | null;
  readonly gitDir: string | null;
  readonly commonDir: string | null;
  /** The direct entries of the state folder, on disk and in the main commit. */
  readonly entries: readonly StateEntry[];
}

const RECORD_FILES: ReadonlySet<string> = new Set(RECORD_KINDS.map((kind) => `${kind}.jsonl`));
const LINK_MODE = "120000";

/** The kind of an entry as `ls-tree` lists it. */
export function treeEntryKind(mode: string, type: string): EntryKind {
  if (mode === LINK_MODE) return "link";
  if (type === "blob") return "file";
  return type === "tree" ? "folder" : "other";
}

function problem(code: string, message: string, path: string): Problem {
  return { code, message, line: 1, path };
}

function linkProblem(path: string): Problem {
  return problem("SOURCE_LINK", `${path} is a symbolic link`, path);
}

function isKnown({ name, kind }: StateEntry): boolean {
  return (kind === "file" && RECORD_FILES.has(name)) || (kind === "folder" && name === "raw");
}

function entryProblems(path: string, entry: StateEntry): Problem[] {
  const file = `${path}/.factory/state/${entry.name}`;
  const where = entry.origin === "main" ? "in the main commit" : "on disk";
  if (entry.kind === "link") return [problem("SOURCE_LINK", `${file} is a symbolic link ${where}`, file)];
  if (isKnown(entry)) return [];
  const message = `${path}: the state folder ${where} holds ${JSON.stringify(entry.name)}, which is no record file`;
  return [problem("STATE_FILE_UNKNOWN", message, file)];
}

/** A path reached through a link is not compared with what git says, which resolves it. */
function placeProblems({ path, links, topLevel, gitDir, commonDir }: CheckoutFacts): Problem[] {
  if (links.length > 0) return links.map(linkProblem);
  if (topLevel !== path) return [problem("SOURCE_NOT_TOP", `${path} is not the top of its working tree`, path)];
  return gitDir === commonDir ? [] : [problem("SOURCE_WORKTREE", `${path} is a linked worktree`, path)];
}

export function sourceProblems(facts: CheckoutFacts): Problem[] {
  const { path, exists, topLevel, entries } = facts;
  if (!exists || topLevel === null) return [problem("SOURCE_MISSING", `there is no git checkout at ${path}`, path)];
  return [...placeProblems(facts), ...entries.flatMap((entry) => entryProblems(path, entry))];
}

/** Git also fails on a checkout it cannot read, which is not a missing one. */
export function checkoutProblems(facts: CheckoutFacts, hasGitEntry: boolean): Problem[] {
  const { path, exists, links, topLevel } = facts;
  if (exists && topLevel === null && links.length === 0 && hasGitEntry) {
    return [problem("SOURCE_UNREADABLE", `${path} cannot be read whole`, path)];
  }
  return sourceProblems(facts);
}

/** A checkout with another problem is not said to be empty: what it holds is not known. */
export function emptyProblems(path: string, records: number, problems: number): Problem[] {
  return records > 0 || problems > 0 ? [] : [problem("SOURCE_EMPTY", `${path} gives no record`, path)];
}
