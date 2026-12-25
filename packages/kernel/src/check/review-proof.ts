import { posix } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { findingPrint } from "./review-journal.ts";
import type { Answers, Envelope, Finding, OpenFinding, Recheck, Replay, ReplayRun } from "./review-shape.ts";

export interface ReplayRequest {
  readonly command: string;
  /** The head as it is, the merge base, or the head after a change that must touch one of `files`, or any file. */
  readonly state: "head" | "base" | { readonly change: string; readonly files?: readonly string[] };
}

/** One proof to run: its command in one or two states. */
export interface ReplayProof {
  readonly id: string;
  readonly print: string;
  readonly purpose: Replay["purpose"];
  readonly requests: readonly ReplayRequest[];
}

export interface ProofRun {
  readonly exit: number | null;
  readonly started: boolean;
  readonly timed_out: boolean;
  readonly over_limit: boolean;
}

const NOT_A_RESULT: ReadonlySet<number> = new Set([124, 126, 127]);
const HIGHEST_OWN_EXIT = 128;

export function proofResult({ exit, started, timed_out: late, over_limit: over }: ProofRun): ReplayRun["result"] {
  if (!started || late || over || exit === null) return "cannot tell";
  if (exit === 0) return "gone";
  return NOT_A_RESULT.has(exit) || exit > HIGHEST_OWN_EXIT ? "cannot tell" : "still there";
}

/** Whether the states of a proof show what its purpose asks. */
export function proofAccepted(purpose: Replay["purpose"], onHead: ReplayRun, onOther: ReplayRun | null): boolean {
  if (purpose === "correction") return onHead.result === "gone";
  if (purpose === "finding") return onHead.result === "still there" && onOther?.result === "gone";
  return onHead.result === "gone" && onOther?.result === "still there";
}

const MANIFESTS: ReadonlySet<string> = new Set(["package.json", "pnpm-lock.yaml", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock", "bun.lockb"]);

/** The installed dependencies are those of the head: they fit the merge base only when the change asks for the same ones. */
export const baseCanRun = (changed: readonly string[]): boolean => !changed.some((path) => MANIFESTS.has(posix.basename(path)));

/** The two states of the proof of a finding; none when it is proved by reading. */
export function findingProof(finding: Finding): ReplayProof | undefined {
  const { proof } = finding;
  if ("read" in proof || proof.harmless === undefined) return undefined;
  const { command, harmless } = proof;
  const other: ReplayRequest["state"] = "after" in harmless ? { change: harmless.after } : "base";
  return { id: finding.id, print: findingPrint(finding), purpose: "finding", requests: [{ command, state: "head" }, { command, state: other }] };
}

interface Held {
  /** The run of the two states, when there was one. */
  readonly first: Replay | undefined;
  /** Whether the accepted proof has runs on this head, and each one is `gone`. */
  readonly gone: boolean;
}

function held(finding: Finding, head: string, replays: readonly Replay[]): Held {
  const print = findingPrint(finding);
  const own = replays.filter((item) => item.id === finding.id && item.print === print);
  const onHead = own.filter((item) => item.purpose === "correction" && item.head === head);
  return { first: own.find((item) => item.purpose === "finding"), gone: onHead.length > 0 && onHead.every((item) => item.on_head.result === "gone") };
}

/** The accepted proof of each finding answered `corrected`, to run on the new head. */
export function correctionProofs(open: readonly OpenFinding[], answers: Answers | null, replays: readonly Replay[], head: string): ReplayProof[] {
  const corrected = new Set((answers?.answers ?? []).filter((item) => item.answer === "corrected").map((item) => item.id));
  return open.flatMap(({ finding }) => {
    const proof = findingProof(finding);
    if (proof === undefined || !corrected.has(finding.id) || held(finding, head, replays).first?.accepted !== true) return [];
    return [{ ...proof, purpose: "correction" as const, requests: proof.requests.slice(0, 1) }];
  });
}

/** The proofs that were never run, by the head where their finding was written. */
export function neverRun(open: readonly OpenFinding[], written: ReadonlyMap<number, string>, replays: readonly Replay[]): Map<string, ReplayProof[]> {
  const found = new Map<string, ReplayProof[]>();
  for (const { finding, since } of open) {
    const proof = findingProof(finding);
    const head = written.get(since);
    if (proof === undefined || head === undefined || held(finding, head, replays).first !== undefined) continue;
    found.set(head, [...(found.get(head) ?? []), proof]);
  }
  return found;
}

/** What a withdrawal of a high finding needs on this head: the proof of the recheck, and the accepted proof of the finding. */
export function withdrawalProofs(open: readonly OpenFinding[], rechecks: readonly Recheck[], replays: readonly Replay[]): ReplayProof[] {
  return rechecks.flatMap(({ id, result, proof }): ReplayProof[] => {
    const finding = open.find((item) => item.finding.id === id)?.finding;
    if (result !== "withdrawn" || finding?.severity !== "high" || proof?.breaks === undefined) return [];
    const { command, breaks } = proof;
    const print = findingPrint(finding);
    const files = [...new Set(finding.where.map((place) => place.file))];
    const sound: ReplayProof = { id, print, purpose: "withdrawal", requests: [{ command, state: "head" }, { command, state: { change: breaks, files } }] };
    const first = findingProof(finding);
    if (first === undefined || replays.find((item) => item.id === id && item.print === print && item.purpose === "finding")?.accepted !== true) return [sound];
    return [{ ...first, purpose: "correction", requests: first.requests.slice(0, 1) }, sound];
  });
}

export interface Since {
  /** The head where the finding was written. */
  readonly head: string;
  readonly commits: readonly string[];
  readonly files: readonly string[];
}

export interface CloseInput {
  readonly envelope: Envelope;
  readonly rechecks: readonly Recheck[];
  /** The open findings of the last record. */
  readonly open: readonly OpenFinding[];
  readonly answers: Answers | null;
  /** Those of every earlier record, then those run for this review. */
  readonly replays: readonly Replay[];
  readonly since: ReadonlyMap<string, Since>;
}

/** Why the finding cannot be closed on this head, else `undefined`. */
function closeFault(input: CloseInput, finding: Finding, recheck: Recheck): string | undefined {
  const { head } = input.envelope;
  const since = input.since.get(finding.id);
  if (since === undefined || since.head === head) return "the head is the one where the finding was written";
  const answer = input.answers?.answers.find((item) => item.id === finding.id) as { readonly commit?: string } | undefined;
  if (!since.commits.includes(answer?.commit ?? "")) return "the commit of the answer is not between the head of the finding and this head";
  if (!("read" in finding.proof)) {
    const { first, gone } = held(finding, head, input.replays);
    if (first === undefined) return "the proof of the finding was never run: `fx review run` runs it";
    if (first.accepted) return gone ? undefined : "the proof of the finding is not `gone` on this head";
  }
  const { where } = recheck;
  const changed = where !== undefined && (where.version ?? "head") === "head" && since.files.includes(where.file);
  return changed ? undefined : "`where` must quote a line of a file that changed since the finding, or name as `whole` one that has no line any more";
}

/** Whether the runs of this head let a high finding be withdrawn. */
function withdrawable(input: CloseInput, finding: Finding): boolean {
  const { head } = input.envelope;
  const print = findingPrint(finding);
  const sound = input.replays.some((item) => item.id === finding.id && item.print === print && item.head === head && item.purpose === "withdrawal" && item.accepted);
  if (!sound) return false;
  if ("read" in finding.proof) return true;
  const { first, gone } = held(finding, head, input.replays);
  return first !== undefined && (!first.accepted || gone);
}

/** The `closed` that the runs do not allow, and the findings withdrawn without the runs that it takes. */
export function closeProblems(input: CloseInput): { readonly problems: readonly Problem[]; readonly stands: readonly string[] } {
  const problems: Problem[] = [];
  const stands: string[] = [];
  for (const recheck of input.rechecks) {
    const finding = input.open.find((item) => item.finding.id === recheck.id)?.finding;
    if (finding === undefined) continue;
    if (recheck.result === "closed") {
      const why = closeFault(input, finding, recheck);
      if (why !== undefined) problems.push(problem("REVIEW_CLOSE", `${finding.id}: ${why}`, 1));
    }
    if (recheck.result === "withdrawn" && finding.severity === "high" && !withdrawable(input, finding)) stands.push(finding.id);
  }
  return { problems, stands };
}

/** The open findings with those that stand back in their place, and `plausible` for each one whose proof was refused. */
export function settledOpen(
  open: ReadonlyMap<string, OpenFinding>,
  earlier: readonly OpenFinding[],
  stands: readonly string[],
  replays: readonly Replay[],
): Map<string, OpenFinding> {
  const settled = new Map<string, OpenFinding>();
  for (const item of earlier) {
    const { id } = item.finding;
    const left = stands.includes(id) ? { ...item, result: "stands" as const } : open.get(id);
    if (left !== undefined) settled.set(id, left);
  }
  for (const [id, item] of open) if (!settled.has(id)) settled.set(id, item);
  for (const [id, item] of settled) {
    const print = findingPrint(item.finding);
    const refused = replays.some((run) => run.id === id && run.print === print && run.purpose === "finding" && !run.accepted);
    if (refused) settled.set(id, { ...item, finding: { ...item.finding, status: "plausible" } });
  }
  return settled;
}
