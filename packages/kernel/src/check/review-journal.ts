import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Actor } from "../state/records.ts";
import {
  conform,
  SESSION_STATES,
  type Answer,
  type Finding,
  type OpenFinding,
  type Replay,
  type ReviewRecord,
  type ReviewResult,
  type SessionState,
} from "./review-shape.ts";
import { decide, type Decision } from "./review-verdict.ts";

export interface Kept {
  readonly name: string;
  readonly sha256: string;
}

interface Line {
  readonly format: 1;
  readonly seq: number;
  readonly at: string;
  readonly previous: string | null;
}

interface OfRound extends Line {
  readonly round: number;
  readonly attempt: number;
  readonly head: string;
}

export interface AttemptEntry extends OfRound {
  readonly kind: "attempt";
  readonly envelope: Kept;
  readonly inputs: readonly Kept[];
}

export interface RecordEntry extends OfRound {
  readonly kind: "record";
  readonly record: Kept;
  readonly report: Kept;
  readonly logs: readonly Kept[];
  readonly schema: Kept;
  readonly content: ReviewRecord;
}

export type JournalAnswer = Answer & { readonly print: string; readonly commit?: string };

export interface AnswersEntry extends Line {
  readonly kind: "answers";
  readonly head: string;
  readonly answers: readonly JournalAnswer[];
}

export interface DecisionEntry extends Line, Decision {
  readonly kind: "decision";
  readonly head: string;
  readonly actor: Actor;
  readonly name: string | null;
  readonly changed_by_me: boolean | null;
  readonly reason: string;
}

export interface AttemptEndEntry extends Line {
  readonly kind: "attempt-end";
  readonly round: number;
  readonly attempt: number;
  readonly state: SessionState;
  readonly cost_usd: number | null;
  readonly model: string | null;
}

/** The GO of the record of `from`, kept for `head`, which only joined `main`. */
export interface KeptEntry extends Line {
  readonly kind: "kept";
  readonly from: string;
  readonly head: string;
  readonly main: string;
  readonly joined: readonly string[];
  readonly replays: readonly Replay[];
  readonly report: Kept;
}

export type Entry = AttemptEntry | AttemptEndEntry | RecordEntry | AnswersEntry | DecisionEntry | KeptEntry;

const REASON_LEAST = 20;
const NAME_LEAST = 2;
const LAST_ROUND = 3;

export const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** JSON with the keys sorted, so that the order in which they were written changes nothing. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const entries = Object.entries(value).filter(([, item]) => item !== undefined).sort(([left], [right]) => (left < right ? -1 : 1));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

export function findingPrint(finding: Finding): string {
  const { severity, title, where, criterion, rule, proof, expected, closed_when } = finding;
  const places = where.map((place) => ({ ...place, version: place.version ?? "head" }));
  return sha256(canonical({ severity, class: finding.class, title, where: places, problem: finding.problem, criterion, rule, proof, expected, closed_when }));
}

type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText: Check = (value) => typeof value === "string";
const isCount: Check = (value) => Number.isInteger(value) && (value as number) > 0;
const orNull = (check: Check): Check => (value) => value === null || check(value);
const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
const oneOf = (...choices: readonly unknown[]): Check => (value) => choices.includes(value);
// A plain name: a line cannot name a file outside the folder of the journal.
const isKept: Check = (value) =>
  isObject(value) && typeof value["name"] === "string" && /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(value["name"]) && isText(value["sha256"]);
const isFindingName: Check = (value) => isObject(value) && isText(value["id"]) && isText(value["print"]);

const isRun: Check = (value) => isObject(value) && oneOf("still there", "gone", "cannot tell")(value["result"]);
const isReplay: Check = (value) =>
  isFindingName(value) && isObject(value) && isText(value["head"]) && oneOf("finding", "correction", "withdrawal")(value["purpose"]) &&
  isRun(value["on_head"]) && orNull(isRun)(value["on_other"]) && oneOf(true, false)(value["accepted"]);

const COMMON: Readonly<Record<string, Check>> = { format: oneOf(1), seq: isCount, at: isText, kind: isText, previous: orNull(isText) };
const OF_ROUND: Readonly<Record<string, Check>> = { round: isCount, attempt: isCount, head: isText };
const SHAPES: Readonly<Record<Entry["kind"], Readonly<Record<string, Check>>>> = {
  "attempt-end": {
    round: isCount,
    attempt: isCount,
    state: oneOf(...SESSION_STATES),
    cost_usd: orNull((value) => typeof value === "number" && value >= 0),
    model: orNull(isText),
  },
  attempt: { ...OF_ROUND, envelope: isKept, inputs: listOf(isKept) },
  record: { ...OF_ROUND, record: isKept, report: isKept, logs: listOf(isKept), schema: isKept },
  answers: { head: isText, answers: listOf((value) => isFindingName(value) && isObject(value) && oneOf("corrected", "disputed", "left")(value["answer"])) },
  decision: {
    action: oneOf("accept", "let-pass", "one-more-round"),
    finding: orNull(isFindingName),
    file: orNull(isText),
    head: isText,
    actor: oneOf("user", "orchestrator"),
    name: orNull(isText),
    changed_by_me: oneOf(true, false, null),
    reason: isText,
  },
  kept: { from: isText, head: isText, main: isText, joined: listOf(isText), replays: listOf(isReplay), report: isKept },
};

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** A line of the journal when it has the shape of its kind, else `undefined`. */
function parsedLine(text: string): Entry | undefined {
  const value = parsed(text);
  if (!isObject(value)) return undefined;
  const kind = value["kind"];
  if (typeof kind !== "string" || !Object.hasOwn(SHAPES, kind)) return undefined;
  const shape = { ...COMMON, ...SHAPES[kind as Entry["kind"]] };
  // A kept GO is read with its own keys only.
  if (kind === "kept" && !Object.keys(value).every((key) => Object.hasOwn(shape, key))) return undefined;
  return Object.entries(shape).every(([key, check]) => check(value[key])) ? (value as unknown as Entry) : undefined;
}

const journalLines = (text: string): string[] => {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

function keptBy(entry: Entry): readonly Kept[] {
  if (entry.kind === "attempt") return [entry.envelope, ...entry.inputs];
  if (entry.kind === "record") return [entry.record, entry.report, ...entry.logs, entry.schema];
  return entry.kind === "kept" ? [entry.report] : [];
}

/** The names of the files that the journal keeps beside it. */
export function keptNames(text: string): string[] {
  return [...new Set(journalLines(text).flatMap((line) => {
    const entry = parsedLine(line);
    return entry === undefined ? [] : keptBy(entry).map((file) => file.name);
  }))];
}

const recordsOf = (entries: readonly Entry[]): RecordEntry[] => entries.filter((entry) => entry.kind === "record");

const openOf = (record: ReviewRecord): Map<string, OpenFinding> => new Map(record.open.map((item) => [item.finding.id, item]));

/** The decisions that count for `head` and the findings `open`: a medium or low one is accepted, a high one is let pass. */
function countedDecisions(entries: readonly Entry[], head: string, open: ReadonlyMap<string, OpenFinding>): Decision[] {
  return entries.flatMap((entry): Decision[] => {
    if (entry.kind !== "decision" || entry.head !== head || entry.action === "one-more-round") return [];
    const { action, finding, file } = entry;
    if (finding === null) return [{ action, finding, file }];
    const held = open.get(finding.id)?.finding;
    if (held === undefined || findingPrint(held) !== finding.print) return [];
    if (held.severity !== "high") return [{ action: "accept", finding, file: null }];
    return action === "let-pass" ? [{ action, finding, file: null }] : [];
  });
}

function computed(record: ReviewRecord, head: string, decisions: readonly Entry[], previous: readonly ReviewRecord[]): ReviewResult {
  const { envelope, review, seen } = record;
  const open = openOf(record);
  return decide({ envelope, review, open, seen, decisions: countedDecisions(decisions, head, open), previous });
}

/** The result of a new record, with every decision of the journal that counts for it. */
export function resultOfNew(record: ReviewRecord, entries: readonly Entry[]): ReviewResult {
  return computed(record, record.envelope.head, entries, recordsOf(entries).map((entry) => entry.content));
}

/** The record of a `record` line read with its own schema and with its result computed again, else why it is wrong. */
function recordContent(
  line: Omit<RecordEntry, "content">,
  files: ReadonlyMap<string, Uint8Array>,
  before: readonly Entry[],
): { readonly content: ReviewRecord } | { readonly why: string } {
  const read = (file: Kept): unknown => parsed(Buffer.from(files.get(file.name) ?? new Uint8Array()).toString("utf8"));
  const checked = conform(read(line.schema), "record", read(line.record));
  if ("problems" in checked) return { why: "its record does not fit its schema" };
  // Left as written: the next envelope names a record by the sha256 of this content.
  const content = checked.value as ReviewRecord;
  const { round, attempt, head } = content.envelope;
  if (round !== line.round || attempt !== line.attempt || head !== line.head) return { why: "its record is of another attempt" };
  const previous = recordsOf(before).map((entry) => entry.content);
  if (!isDeepStrictEqual(computed(content, head, before, previous), content.result)) return { why: "its record has another result than the one computed again" };
  return { content };
}

/** The entry of one line that fits after `before`, else why it does not. */
function fitted(line: Entry, previous: string | null, files: ReadonlyMap<string, Uint8Array>, before: readonly Entry[]): { readonly entry: Entry } | { readonly why: string } {
  if (line.seq !== before.length + 1) return { why: "its seq is not the next number" };
  if (line.previous !== previous) return { why: "its previous is not the sha256 of the line before" };
  const wrong = keptBy(line).find((file) => {
    const bytes = files.get(file.name);
    return bytes === undefined || sha256(bytes) !== file.sha256;
  });
  if (wrong !== undefined) return { why: `the file ${wrong.name} is absent or changed` };
  if (line.kind !== "record") return { entry: line };
  const attempted = before.some((entry) => entry.kind === "attempt" && entry.round === line.round && entry.attempt === line.attempt && entry.head === line.head);
  if (!attempted) return { why: "the record follows no attempt of its own" };
  if (recordsOf(before).some((entry) => entry.round === line.round)) return { why: "the round has a second record" };
  const record = recordContent(line, files, before);
  return "why" in record ? record : { entry: { ...line, content: record.content } };
}

/** The entries of a journal whose chain and files are sound. */
export function readJournal(text: string, files: ReadonlyMap<string, Uint8Array>): { readonly entries: readonly Entry[] } | { readonly problems: readonly Problem[] } {
  const entries: Entry[] = [];
  let previous: string | null = null;
  for (const [index, written] of journalLines(text).entries()) {
    const line = parsedLine(written);
    const found = line === undefined ? { why: "it is not a line of the journal" } : fitted(line, previous, files, entries);
    if ("why" in found) {
      const seq = line?.seq ?? index + 1;
      return { problems: [problem("REVIEW_JOURNAL_BROKEN", `the journal is broken at seq ${String(seq)}: ${found.why}`, index + 1)] };
    }
    entries.push(found.entry);
    previous = sha256(written);
  }
  return { entries };
}

export const lastRecord = (entries: readonly Entry[]): RecordEntry | undefined => recordsOf(entries).at(-1);

export type State = (ReviewResult & { readonly since: number }) | { readonly none: string };

/** The verdict of now for `head`: that of the last record, with every decision that counts. */
export function stateNow(entries: readonly Entry[], head: string): State {
  const records = recordsOf(entries);
  const last = records.at(-1);
  if (last === undefined) return { none: "there is no record" };
  if (last.head !== head) return { none: `the last record is for ${last.head}, not for ${head}` };
  const previous = records.slice(0, -1).map((entry) => entry.content);
  return { ...computed(last.content, head, entries, previous), since: last.round };
}

/** The answers of the last `answers` line written after the last record for `head`, when that record asks for them. */
export function answersFor(entries: readonly Entry[], head: string): readonly JournalAnswer[] | null {
  const last = lastRecord(entries);
  if (last === undefined) return null;
  const state = stateNow(entries, last.head);
  if ("none" in state || state.verdict !== "NO-GO") return null;
  const line = entries.slice(entries.indexOf(last)).findLast((entry) => entry.kind === "answers" && entry.head === head);
  return line?.kind === "answers" ? line.answers : null;
}

const moreRounds = (entries: readonly Entry[]): boolean => entries.some((entry) => entry.kind === "decision" && entry.action === "one-more-round");

type Refused = { readonly problems: readonly Problem[] };

const refused = (code: string, message: string): Refused => ({ problems: [problem(code, message, 1)] });

/** The round and the attempt of a review of `head`, or why there is none. */
export function nextReview(entries: readonly Entry[], head: string): { readonly round: number; readonly attempt: number } | Refused {
  const last = lastRecord(entries);
  const round = (last?.round ?? 0) + 1;
  const attempt = entries.filter((entry) => entry.kind === "attempt" && entry.round === round).length + 1;
  if (last === undefined) return { round, attempt };
  const state = stateNow(entries, last.head);
  const passed = "verdict" in state && state.verdict !== "NO-GO";
  if (passed && last.head === head) return refused("REVIEW_DONE", `${head} has its ${state.verdict}`);
  const allowed = last.round === LAST_ROUND && entries.some((entry) => entry.kind === "decision" && entry.action === "one-more-round" && entry.head === last.head);
  if (last.round >= LAST_ROUND && !allowed) return refused("REVIEW_ROUNDS_USED", `the ${String(last.round)} rounds are used`);
  if (!passed) {
    const answers = answersFor(entries, head) ?? [];
    const missing = last.content.open.filter(({ finding }) => !answers.some((item) => item.id === finding.id && item.print === findingPrint(finding)));
    if (missing.length > 0) {
      const ids = missing.map(({ finding }) => finding.id).join(", ");
      return refused("REVIEW_ANSWER", `give the answers for ${head} with \`fx review answer\`: ${ids} have none`);
    }
  }
  return { round, attempt };
}

export interface AnswerInput {
  readonly open: ReadonlyMap<string, OpenFinding>;
  readonly answers: { readonly answers: readonly JournalAnswer[] };
  readonly history: readonly Entry[];
  /** For each open finding, the commits between the head where it was written and the head of the answers. */
  readonly between: ReadonlyMap<string, readonly string[]>;
}

const DISPUTE_RESULTS: ReadonlySet<string> = new Set(["withdrawn", "stands", "cannot_tell"]);

function answerFault(input: AnswerInput, answer: JournalAnswer, finding: Finding): string | undefined {
  const rechecks = recordsOf(input.history).flatMap((entry) => entry.content.review.rechecks ?? []).filter((item) => item.id === answer.id);
  if (answer.answer === "corrected") {
    const inside = input.between.get(answer.id)?.includes(answer.commit ?? "") === true;
    return inside ? undefined : "the commit is not between the head where the finding was written and this head";
  }
  if (answer.answer === "disputed") return rechecks.some((item) => DISPUTE_RESULTS.has(item.result)) ? "the finding was disputed once already" : undefined;
  return finding.severity === "high" && rechecks.at(-1)?.result !== "cannot_tell" ? "a high finding cannot be left" : undefined;
}

export function answerProblems(input: AnswerInput): Problem[] {
  const problems: Problem[] = [];
  const report = (code: string, message: string): void => { problems.push(problem(code, message, 1)); };
  for (const answer of input.answers.answers) {
    const finding = input.open.get(answer.id)?.finding;
    if (finding === undefined) report("REVIEW_ANSWER", `${answer.id} is not an open finding`);
    else if (findingPrint(finding) !== answer.print) report("REVIEW_PRINT", `${answer.id} has another fingerprint`);
    else {
      const why = answerFault(input, answer, finding);
      if (why !== undefined) report("REVIEW_ANSWER", `${answer.id}: ${why}`);
    }
  }
  for (const id of input.open.keys()) {
    const count = input.answers.answers.filter((answer) => answer.id === id).length;
    if (count !== 1) report("REVIEW_ANSWER", `${id} has ${String(count)} answers`);
  }
  return problems;
}

/** The last attempt, when it is for `head` and has no record yet. */
export function openAttempt(entries: readonly Entry[], head: string): { readonly attempt: AttemptEntry } | Refused {
  const attempt = entries.findLast((entry) => entry.kind === "attempt");
  if (attempt === undefined) return refused("REVIEW_ATTEMPT", "there is no attempt: run `fx review prepare`");
  if (attempt.head !== head) return refused("REVIEW_ATTEMPT", `the last attempt is for ${attempt.head}: run \`fx review prepare\``);
  const later = entries.slice(entries.indexOf(attempt));
  if (later.some((entry) => entry.kind === "record")) return refused("REVIEW_ATTEMPT", "the last attempt has its record already");
  if (later.some((entry) => entry.kind === "attempt-end" && entry.round === attempt.round && entry.attempt === attempt.attempt)) {
    return refused("REVIEW_ATTEMPT", "the last attempt has its end already: run `fx review prepare`");
  }
  return { attempt };
}

export interface DecisionAsk {
  readonly action: Decision["action"];
  readonly head: string;
  readonly finding: { readonly id: string; readonly print: string } | null;
  readonly file: string | null;
  readonly actor: Actor;
  /** Given by `decide` only. */
  readonly name: string | null;
  /** Given by `accept` only. */
  readonly changed_by_me: boolean | null;
  readonly reason: string;
}

function subjectProblems(last: RecordEntry, { action, finding, file }: DecisionAsk): readonly Problem[] {
  if (file !== null) {
    const { not_covered, not_seen } = last.content.result;
    return [...not_covered, ...not_seen].includes(file) ? [] : refused("REVIEW_DECISION", `${file} is not a file that the last review left out`).problems;
  }
  if (finding === null) return [];
  const held = openOf(last.content).get(finding.id)?.finding;
  if (held === undefined) return refused("REVIEW_DECISION", `${finding.id} is not an open finding`).problems;
  if (findingPrint(held) !== finding.print) return refused("REVIEW_PRINT", `${finding.id} has another fingerprint`).problems;
  if (action === "accept" && held.severity === "high") return refused("REVIEW_DECISION", `${finding.id} is high: it is corrected, or the user lets it pass`).problems;
  return [];
}

/** Why an `accept` or a `decide` is refused; none lets it be written. */
export function decisionProblems(entries: readonly Entry[], ask: DecisionAsk): readonly Problem[] {
  const { action, head, actor, name, changed_by_me: changed, reason } = ask;
  if (action === "let-pass" && actor !== "user") return refused("REVIEW_USER_ONLY", "only the user lets a finding or a file pass").problems;
  if (actor === "orchestrator" && changed === true) {
    return refused("REVIEW_ACCEPT_OWN", "nobody accepts a finding on their own change: correct it, or ask the user").problems;
  }
  const last = lastRecord(entries);
  if (action === "one-more-round" && (last?.round !== LAST_ROUND || moreRounds(entries))) {
    return refused("REVIEW_ROUNDS_USED", "one more round is allowed once, after the record of round 3").problems;
  }
  if (last?.head !== head) return refused("REVIEW_DECISION", `${head} is not the head of the last record`).problems;
  const about = subjectProblems(last, ask);
  if (about.length > 0) return about;
  if (reason.trim().length < REASON_LEAST) return refused("REVIEW_DECISION", `the reason must have at least ${String(REASON_LEAST)} characters`).problems;
  if (name !== null && name.trim().length < NAME_LEAST) return refused("REVIEW_DECISION", `the name must have at least ${String(NAME_LEAST)} characters`).problems;
  return [];
}

/** What is at the path of the folder of the records. */
export interface FolderFacts {
  readonly value: string | undefined;
  readonly absolute: boolean;
  readonly kind: "folder" | "link" | "other" | "none";
  readonly mode: number;
  readonly in_work_tree: boolean;
}

export function folderProblems({ value, absolute, kind, mode, in_work_tree: inside }: FolderFacts): readonly Problem[] {
  const faults: readonly (readonly [boolean, string])[] = [
    [value === undefined || value === "", "FX_REVIEW_RECORDS does not name the folder of the records"],
    [!absolute, "FX_REVIEW_RECORDS is not an absolute path"],
    [kind === "link", "the folder of the records is a link"],
    [kind !== "folder", "the folder of the records does not exist"],
    [inside, "the folder of the records is inside a git work tree"],
    [(mode & 0o077) !== 0, "the folder of the records gives rights to other users"],
  ];
  const found = faults.find(([wrong]) => wrong);
  return found === undefined ? [] : refused("REVIEW_RECORDS_FOLDER", found[1]).problems;
}

export interface PullRequest {
  readonly title: string;
  readonly body: string;
  readonly state: string;
  readonly baseRefName: string;
  readonly headRefOid: string;
  readonly isCrossRepository: boolean;
}

/** The pull request that `gh` printed; `undefined` when a field is missing. */
export function parsedPull(text: string): PullRequest | undefined {
  const value = parsed(text);
  const shape: Readonly<Record<keyof PullRequest, Check>> = {
    title: isText, body: isText, state: isText, baseRefName: isText, headRefOid: isText, isCrossRepository: oneOf(true, false),
  };
  return isObject(value) && Object.entries(shape).every(([key, check]) => check(value[key])) ? (value as unknown as PullRequest) : undefined;
}

export function pullProblems(pull: PullRequest, head: string): readonly Problem[] {
  if (pull.isCrossRepository) return refused("REVIEW_FOREIGN", "the branch is in another repository: the factory runs nothing for such a change").problems;
  if (pull.state !== "OPEN") return refused("REVIEW_PULL", "the pull request is not open").problems;
  if (pull.baseRefName !== "main") return refused("REVIEW_PULL", "the base of the pull request is not main").problems;
  if (pull.headRefOid !== head) return refused("REVIEW_PULL", `the head of the pull request is ${pull.headRefOid}, not ${head}`).problems;
  return [];
}

export const lockName = (generation: number): string => (generation === 0 ? "lock" : `lock-${String(generation)}`);

/** The generation of the newest lock file among `names`; `undefined` when there is none. */
export function newestLock(names: readonly string[]): number | undefined {
  const generations = names.flatMap((name) => {
    const found = /^lock(?:-([1-9]\d*))?$/.exec(name);
    return found === null ? [] : [Number(found[1] ?? 0)];
  });
  return generations.length === 0 ? undefined : Math.max(...generations);
}

/** The process number that a lock file holds; `undefined` when it holds none. */
export function lockHolder(text: string): number | undefined {
  const number = Number(text.trim());
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}
