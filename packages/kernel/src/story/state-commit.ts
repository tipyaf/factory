import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { localOnlyRecords } from "./sync.ts";

export interface StateFileTexts {
  /** The main checkout's text of the file. */
  readonly work: string;
  /** The text at the integration branch's tip, `undefined` when the tip has no such file. */
  readonly tip: string | undefined;
}

export interface StateCommitPlan {
  /** Each path to write → its whole new text. */
  readonly writes: Readonly<Record<string, string>>;
  readonly problems: readonly Problem[];
}

export interface FileChange {
  readonly path: string;
  /** The letter of `git diff-tree`. */
  readonly status: string;
  /** The new mode. */
  readonly mode: string;
  readonly before: string | undefined;
  readonly after: string | undefined;
}

const STATE_FILE = /^\.factory\/state\/[A-Za-z0-9._-]+\.jsonl$/;

function recordLines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}

function isObjectLine(line: string): boolean {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

function diverged(path: string, why: string): Problem {
  return problem("STATE_COMMIT_DIVERGED", `${path} ${why}; repair it by hand, the records stay in the working tree`, 1);
}

/** What the state commit writes: the tip's text followed by the lines of the main checkout it lacks, never a rewrite. Pure (REQ-034/S-1). */
export function stateCommitPlan(files: Readonly<Record<string, StateFileTexts>>): StateCommitPlan {
  const writes: Record<string, string> = {};
  const problems: Problem[] = [];
  for (const [path, { work, tip }] of Object.entries(files)) {
    // The PR walk accepts only these names; a commit holding another one would make `fx request pr` refuse.
    if (!STATE_FILE.test(path)) continue;
    if (![...recordLines(work), ...recordLines(tip ?? "")].every(isObjectLine)) {
      problems.push(diverged(path, "holds a line that is not a JSON object"));
      continue;
    }
    if (tip === undefined) {
      if (recordLines(work).length > 0) writes[path] = work;
      continue;
    }
    const added = localOnlyRecords(work, tip);
    if (added.length === 0) continue;
    if (tip !== "" && !tip.endsWith("\n")) {
      problems.push(diverged(path, "lacks its final line feed on the integration branch"));
      continue;
    }
    writes[path] = tip + added.map((line) => `${line}\n`).join("");
  }
  return problems.length > 0 ? { writes: {}, problems } : { writes, problems };
}

function isAppend(change: FileChange): boolean {
  if (!STATE_FILE.test(change.path) || change.mode !== "100644" || change.after === undefined) return false;
  if (change.status === "A") return true;
  if (change.status !== "M" || change.before === undefined) return false;
  return (change.before === "" || change.before.endsWith("\n")) && change.after.startsWith(change.before);
}

/** True when a commit only appends to state files: added files and lines at the end of existing ones. Pure (REQ-034/S-1). */
export function stateOnlyCommit(changes: readonly FileChange[]): boolean {
  return changes.length > 0 && changes.every(isAppend);
}

/** `unread` when a commit that may be state-only has a content git could not give; `changes` is undefined when git could not list them. Pure (REQ-083/S-4). */
export function commitKind(changes: readonly FileChange[] | undefined): "state" | "code" | "unread" {
  if (changes === undefined) return "unread";
  if (stateOnlyCommit(changes)) return "state";
  const mayBeState = changes.length > 0 && changes.every((change) => STATE_FILE.test(change.path) && change.mode === "100644");
  const unread = changes.some((change) => (change.status !== "A" && change.before === undefined) || change.after === undefined);
  return mayBeState && unread ? "unread" : "code";
}
