import { createHash } from "node:crypto";
import { findingPrint, stateNow, type Entry, type RecordEntry } from "./review-journal.ts";
import { findingProof, type ReplayProof } from "./review-proof.ts";
import type { Finding, Replay, ReviewFile, ReviewRecord } from "./review-shape.ts";
import { STATE_RECORD } from "./review-subject.ts";
import { harmless } from "./review-verdict.ts";

export interface FileChange {
  readonly kind: ReviewFile["kind"];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** The mode and id of the new content when the diff of the file shows no line, else null. */
  readonly other: string | null;
}

const sameLines = (left: readonly string[], right: readonly string[]): boolean => left.length === right.length && left.every((line, index) => line === right[index]);

function fileFault(before: FileChange | undefined, after: FileChange | undefined): string | undefined {
  if (before === undefined || after === undefined) return before === undefined ? "it is changed only after the join" : "it is no longer changed after the join";
  if (before.kind !== after.kind) return `its kind was ${before.kind} and is ${after.kind}`;
  if (before.kind === "record") return undefined;
  if (!sameLines(before.added, after.added)) return "its added lines are not the same";
  if (!sameLines(before.removed, after.removed)) return "its removed lines are not the same";
  return before.other === after.other ? undefined : "its content is not the same";
}

/** Why two heads do not hold the same change; the lines of a record are left to `recordJoinFault`. */
export function sameChange(before: ReadonlyMap<string, FileChange>, after: ReadonlyMap<string, FileChange>): string | undefined {
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const why = fileFault(before.get(path), after.get(path));
    if (why !== undefined) return `${path}: ${why}`;
  }
  return undefined;
}

/** Whether `bytes` are the content of the blob `oid`, with no filter of git between them. */
export function isBlob(bytes: Uint8Array, oid: string): boolean {
  return createHash(oid.length === 40 ? "sha1" : "sha256").update(`blob ${String(bytes.length)}\0`).update(bytes).digest("hex") === oid;
}

/** The added and removed lines of the diff of one file. */
export function diffLines(diff: string): Pick<FileChange, "added" | "removed"> {
  const added: string[] = [];
  const removed: string[] = [];
  let inHunk = false;
  let last: string[] | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("\\")) last?.push(`${last.pop() ?? ""}\n${line}`);
    else if (inHunk) {
      last = line.startsWith("+") ? added : line.startsWith("-") ? removed : undefined;
      last?.push(line.slice(1));
    }
  }
  return { added, removed };
}

/** One character for each byte, cut at the line feed only. */
function byteLines(bytes: Uint8Array | undefined): { readonly lines: readonly string[]; readonly ended: boolean } {
  const lines = Buffer.from(bytes ?? new Uint8Array()).toString("latin1").split("\n");
  const ended = lines.at(-1) === "";
  if (ended) lines.pop();
  return { lines, ended };
}

const shown = (line: string): string => harmless(Buffer.from(line, "latin1").toString("utf8"));

function counted(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

/** Why the joined lines do not hold each line as often as the side that has more of it. */
function countFault(sides: readonly (readonly string[])[], joined: readonly string[]): string | undefined {
  const most = new Map<string, number>();
  for (const side of sides) for (const [line, count] of counted(side)) most.set(line, Math.max(count, most.get(line) ?? 0));
  const held = new Map<string, number>();
  for (const [index, line] of joined.entries()) {
    const count = (held.get(line) ?? 0) + 1;
    held.set(line, count);
    const allowed = most.get(line);
    if (allowed === undefined) return `line ${String(index + 1)} is on neither side: it was changed or added`;
    if (count > allowed) return `line ${String(index + 1)} is doubled`;
  }
  const lost = [...most].find(([line, count]) => (held.get(line) ?? 0) < count);
  return lost === undefined ? undefined : `a line is lost: ${shown(lost[0])}`;
}

/** The number of the first joined line after which the lines left cannot give the side its order. */
function firstOutOfOrder(side: readonly string[], joined: readonly string[]): number | undefined {
  const left = counted(joined);
  const needed = counted(side);
  let at = 0;
  for (const [index, line] of joined.entries()) {
    left.set(line, (left.get(line) ?? 0) - 1);
    if (side[at] === line) {
      needed.set(line, (needed.get(line) ?? 0) - 1);
      at += 1;
    }
    if ((needed.get(line) ?? 0) > (left.get(line) ?? 0)) return index + 1;
  }
  return undefined;
}

function orderFault(sides: readonly (readonly string[])[], joined: readonly string[]): string | undefined {
  const wrong = sides.flatMap((side) => firstOutOfOrder(side, joined) ?? []);
  return wrong.length === 0 ? undefined : `line ${String(Math.min(...wrong))} is not in the order of a side`;
}

/** Why a joined state record is not exactly the lines of both sides, each in its order. */
export function recordJoinFault(ours: Uint8Array | undefined, theirs: Uint8Array | undefined, joined: Uint8Array): string | undefined {
  const named = [["the first side", byteLines(ours)], ["the side of main", byteLines(theirs)], ["the joined file", byteLines(joined)]] as const;
  const open = named.find(([, file]) => !file.ended);
  if (open !== undefined) return `line ${String(open[1].lines.length)} of ${open[0]} does not end with a line feed`;
  const [left, right, both] = [named[0][1].lines, named[1][1].lines, named[2][1].lines];
  return countFault([left, right], both) ?? orderFault([left, right], both);
}

/** The proofs that a kept head needs: one for each closed finding whose proof was accepted. */
export function dueProofs(records: readonly ReviewRecord[]): readonly ReplayProof[] {
  const findings = new Map<string, Finding>();
  for (const record of records) {
    for (const finding of [...record.review.findings, ...record.open.map((item) => item.finding)]) findings.set(finding.id, finding);
  }
  const replays = records.flatMap((record) => record.replays ?? []);
  const closed = records.flatMap((record) => record.review.rechecks ?? []).filter((recheck) => recheck.result === "closed");
  return [...new Set(closed.map((recheck) => recheck.id))].flatMap((id): ReplayProof[] => {
    const finding = findings.get(id);
    const proof = finding === undefined ? undefined : findingProof(finding);
    if (finding === undefined || proof === undefined) return [];
    const print = findingPrint(finding);
    const accepted = replays.some((item) => item.id === id && item.print === print && item.purpose === "finding" && item.accepted);
    return accepted ? [{ ...proof, purpose: "correction", requests: proof.requests.slice(0, 1) }] : [];
  });
}

/** The due proofs that did not come back with `gone` on `head`. */
export function unproved(due: readonly ReplayProof[], replays: readonly Replay[], head: string): readonly string[] {
  return due
    .filter(({ id, print }) => !replays.some((item) => item.id === id && item.print === print && item.head === head && item.on_head.result === "gone"))
    .map(({ id }) => id);
}

/** The record whose GO can be kept for `head`, else why there is nothing to keep. */
export function keepable(entries: readonly Entry[], head: string): { readonly last: RecordEntry } | { readonly why: string } {
  const last = entries.findLast((entry) => entry.kind === "record");
  if (last === undefined) return { why: "there is no record" };
  const state = stateNow(entries, last.head);
  if (!("verdict" in state) || state.verdict !== "GO") return { why: `${last.head} has no GO` };
  if (entries.some((entry) => entry.kind === "record" && entry.content.made_by !== "run")) return { why: "a round of the journal was made by hand" };
  if (head === last.head) return { why: `${head} is the reviewed head` };
  const again = entries.slice(entries.indexOf(last)).some((entry) => entry.kind === "kept" && entry.head === head);
  return again ? { why: `the GO is kept for ${head} already` } : { last };
}

export interface KeptReport {
  readonly head: string;
  readonly from: string;
  readonly joined: readonly string[];
  /** What of `main` is not the one of the record. */
  readonly moved: readonly ("text" | "schema")[];
}

export function keptReport({ head, from, joined, moved }: KeptReport): string {
  const lines = [
    `VERDICT GO ${head}`,
    `kept from ${from}`,
    ...joined.map((path) => `joined by hand: ${harmless(path)}`),
    ...(moved.length === 0 ? [] : [`the review ${moved.join(" and ")} of main: not the one of the record`]),
  ];
  return `${lines.join("\n")}\n`;
}

export interface AutomaticMerge {
  readonly tree: string;
  readonly conflicts: readonly string[];
}

const TREE_ID = /^[0-9a-f]{40,64}$/;

/** The messages of `git merge-tree -z`, each as its paths and its type; `undefined` when they cannot be read. */
function messagesOf(fields: readonly string[]): { readonly paths: readonly string[]; readonly type: string }[] | undefined {
  const found: { paths: string[]; type: string }[] = [];
  let at = 0;
  while (at < fields.length) {
    const count = /^\d+$/.test(fields[at] ?? "") ? Number(fields[at]) : undefined;
    // The paths, a type and a text follow the count.
    if (count === undefined || at + count + 3 > fields.length) return undefined;
    found.push({ paths: fields.slice(at + 1, at + 1 + count), type: fields[at + 1 + count] ?? "" });
    at += count + 3;
  }
  return found;
}

/** What `git merge-tree --write-tree --name-only -z` says, else why it is not a merge that can be judged. */
export function automaticMerge(code: number, output: string): AutomaticMerge | { readonly fault: string } {
  const fields = output.split("\0");
  if (fields.at(-1) === "") fields.pop();
  const [tree = "", ...rest] = fields;
  const failed = { fault: `git cannot merge the parents (exit code ${String(code)})` };
  if (!TREE_ID.test(tree) || (code !== 0 && code !== 1)) return failed;
  if (code === 0) return { tree, conflicts: [] };
  const end = rest.indexOf("");
  const conflicts = end < 0 ? rest : rest.slice(0, end);
  if (conflicts.length === 0) return failed;
  const messages = messagesOf(end < 0 ? [] : rest.slice(end + 1));
  if (messages === undefined) return { fault: "the messages of the merge cannot be read" };
  const other = messages.find(({ type, paths }) => type.startsWith("CONFLICT") && (paths.length === 0 || paths.some((path) => !conflicts.includes(path))));
  if (other !== undefined) return { fault: `${other.paths.join(", ")}: git reports ${other.type}` };
  return { tree, conflicts };
}

/** Why a file cannot be joined by hand, whatever its lines. */
export function handJoinFault(path: string, mode: string | undefined): string | undefined {
  if (!STATE_RECORD.test(path)) return "it is not the automatic merge, and it is not a state record";
  if (mode === undefined) return "the state record is removed";
  return mode === "100644" ? undefined : `the state record has the mode ${mode}`;
}
