import { dirname, posix } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { parse } from "yaml";
import { closing, problemText, Stop, stop, examined, shaped, type Earlier } from "../cli/review-lint-main.ts";
import { keptGuaranteeProblems } from "../check/review-examine.ts";
import {
  answersFor,
  nextReview,
  resultOfNew,
  type AttemptEntry,
  type Kept,
  pullProblems,
  parsedPull,
} from "../check/review-journal.ts";
import {
  correctionProofs,
  findingProof,
  neverRun,
  proofAccepted,
  settledOpen,
  withdrawalProofs,
  type ReplayProof,
} from "../check/review-proof.ts";
import { tellsSomething } from "../check/review-compare.ts";
import { hasCode } from "../check/review-round.ts";
import { MODES } from "../check/review-set.ts";
import {
  changedRequests,
  cloneFault,
  continuedStart,
  factsText,
  firstLeft,
  gateRecords,
  gateState,
  gives,
  guaranteeList,
  lastGates,
  recordsAfterStop,
  unreadCount,
  type Collected,
} from "../check/review-run.ts";
import {
  joinReviews,
  leftAfter,
  nextAttempt,
  reviewSettings,
  sessionCommand,
  sessionState,
  type Attempt,
  type Left,
  type Limits,
} from "../check/review-session.ts";
import {
  conform,
  type Answers,
  type Envelope,
  type OpenFinding,
  type Replay,
  type ReplayRun,
  type Review,
  type ReviewRecord,
  type Seen,
  type SessionState,
  type SessionSummary,
} from "../check/review-shape.ts";
import { hunkLines } from "../check/review-subject.ts";
import { decide, displayed, reviewReport, type ChangedLines } from "../check/review-verdict.ts";
import { maskSecrets } from "../check/secrets.ts";
import { git, gitFailure } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { GATES_FILE } from "../state/records.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import {
  cloneInto,
  inspectClone,
  installDependencies,
  makeFolder,
  putInput,
  putSession,
  removeFolder,
  runSession,
  toolVersions,
  writtenText,
  type Folder,
  type ReviewPorts,
} from "./review-box.ts";
import { blobText, buildReview, changeDiff, type ReviewInputs } from "./review-inputs.ts";
import { appendLine, keep, loadJournal, locked, pullFolder, withdrawnFact, type Journal } from "./review-journal.ts";
import { commitPack, fetchMissing, forbiddenObjects, ghText, kernelFiles, MAIN, readPullRequest } from "./review-pull.ts";

const PROJECT = ".factory/project.yaml";
const REMOVE_TRIES = 2;
const SIGNAL = "the command was stopped by a signal";

/** What a step gives, or a stop with its problems. */
export function sound<T extends object>(result: T | { readonly problems: readonly Problem[] }, exit: number = 2): T {
  if ("problems" in result) throw new Stop(result.problems, exit);
  return result;
}

export const journalOf = async (folder: string): Promise<Journal> => sound<Journal>(await loadJournal(folder));

/** Runs `write` with the journal, as the only command that writes for this pull request. */
export const writing = async <T extends object>(folder: string, write: (journal: Journal) => Promise<T>): Promise<T> =>
  sound<T>(await locked(folder, async () => write(await journalOf(folder))));

export const keptText = (journal: Journal, file: Kept): string => Buffer.from(journal.files.get(file.name) ?? new Uint8Array()).toString("utf8");

export const attemptPrefix = ({ round, attempt }: { readonly round: number; readonly attempt: number }): string =>
  `round-${String(round)}-attempt-${String(attempt)}-`;

export const earlierRecords = (journal: Journal): ReviewRecord[] => journal.entries.flatMap((entry) => (entry.kind === "record" ? [entry.content] : []));

export const fetchEarlierHeads = (root: string, journal: Journal): Promise<void> =>
  fetchMissing(root, earlierRecords(journal).map((record) => record.envelope.head));

export interface Asked {
  readonly pr: number;
  readonly head: string;
  readonly title: string;
  readonly description: string;
  readonly facts: string;
  readonly settings: Pick<Envelope, "model" | "effort" | "mode" | "limit_minutes"> | null;
  /** The commit of `main`; its tip when not given. */
  readonly main?: string | undefined;
  /** The proofs run before this session. */
  readonly replays?: readonly Replay[] | undefined;
}

/** The inputs of the next attempt of the journal. */
export async function nextInputs(root: string, journal: Journal, asked: Asked): Promise<{ readonly next: { readonly round: number; readonly attempt: number }; readonly inputs: ReviewInputs }> {
  const next = sound(nextReview(journal.entries, asked.head), 1);
  const answers = answersFor(journal.entries, asked.head);
  await fetchEarlierHeads(root, journal);
  const inputs = sound<ReviewInputs>(
    await buildReview({
      root, ...asked, trial: false, main: asked.main ?? MAIN, text: null, round: next.round, attempt: next.attempt,
      previous: earlierRecords(journal), answers: answers === null ? null : { format: 1, answers },
      replays: asked.replays ?? [],
    }),
  );
  return { next, inputs };
}

/** Keeps the inputs of an attempt and writes its line. */
export async function writeAttempt(journal: Journal, next: { readonly round: number; readonly attempt: number }, inputs: ReviewInputs): Promise<void> {
  const prefix = attemptPrefix(next);
  const kept: Kept[] = [];
  for (const [name, bytes] of [...inputs.files, ["description.md", Buffer.from(inputs.description)] as const]) {
    kept.push(await keep(journal.folder, `${prefix}${name}`, bytes));
  }
  const envelope = kept.find((file) => file.name === `${prefix}envelope.json`);
  await appendLine(journal, "attempt", { ...next, head: inputs.envelope.head, envelope, inputs: kept.filter((file) => file !== envelope) });
}

export const envelopeBytes = (inputs: ReviewInputs): Uint8Array => inputs.files.get("envelope.json") ?? new Uint8Array();

/** The inputs of the last attempt, built again from what was kept and from the commits of its envelope. */
export async function rebuilt(root: string, journal: Journal, attempt: AttemptEntry): Promise<ReviewInputs> {
  const envelope = JSON.parse(keptText(journal, attempt.envelope)) as Envelope;
  const input = (name: string): string | undefined => {
    const file = attempt.inputs.find((item) => item.name === `${attemptPrefix(attempt)}${name}`);
    return file === undefined ? undefined : keptText(journal, file);
  };
  const answers = input("answers.json");
  const earlier = earlierRecords(journal).flatMap((record) => record.replays ?? []);
  const inputs = sound<ReviewInputs>(
    await buildReview({
      root, pr: envelope.pr, trial: false, main: envelope.main, head: envelope.head, text: null, title: envelope.title,
      description: input("description.md") ?? "", facts: input("facts.json") ?? "", round: attempt.round, attempt: attempt.attempt,
      previous: earlierRecords(journal), answers: answers === undefined ? null : (JSON.parse(answers) as Answers),
      settings: { model: envelope.model, effort: envelope.effort, mode: envelope.mode, limit_minutes: envelope.limit_minutes },
      replays: (JSON.parse(input("replays.json") ?? "[]") as readonly Replay[]).slice(earlier.length),
    }),
  );
  if (Buffer.compare(envelopeBytes(inputs), Buffer.from(keptText(journal, attempt.envelope))) !== 0) {
    throw stop("REVIEW_ENVELOPE", "the envelope built now is not the one of the attempt");
  }
  return inputs;
}

export interface Judged {
  readonly envelope: Envelope;
  readonly schemaText: string;
  readonly review: Review;
  readonly open: ReadonlyMap<string, OpenFinding>;
  /** A problem for each finding withdrawn without a sound proof; the review counts all the same. */
  readonly withdrawn: readonly Problem[];
  readonly logs: readonly string[];
  readonly seen: Seen;
}

/** What `replays.json` and `since.json` of these inputs let the file close; `undefined` in round 1. */
function closingOf(inputs: ReviewInputs, review: Review, earlier: Earlier, after: readonly Replay[] = []): ReturnType<typeof closing> | undefined {
  const text = (name: string): string | undefined => {
    const bytes = inputs.files.get(name);
    return bytes === undefined ? undefined : Buffer.from(bytes).toString("utf8");
  };
  const [replays, since] = [text("replays.json"), text("since.json")];
  return replays === undefined || since === undefined ? undefined : closing(inputs.envelope, review, earlier, { replays, since }, after);
}

const schemaOf = (inputs: ReviewInputs): string => Buffer.from(inputs.files.get("findings.schema.json") ?? new Uint8Array()).toString("utf8");

export function answersOf(inputs: ReviewInputs): Answers | null {
  const answers = inputs.files.get("answers.json");
  return answers === undefined ? null : (JSON.parse(Buffer.from(answers).toString("utf8")) as Answers);
}

async function changedLines(root: string, envelope: Envelope): Promise<Map<string, ChangedLines>> {
  const changed = new Map<string, ChangedLines>();
  for (const path of envelope.files_to_cover) changed.set(path, hunkLines(await changeDiff(root, envelope.merge_base, envelope.head, [path])));
  return changed;
}

/** The file of the reviewer and the logs of its session; a file that cannot be used stops with exit code 2. */
export async function judge(root: string, inputs: ReviewInputs, text: string, path: string, readLogs: () => Promise<readonly string[]>, earlier: Earlier, after: readonly Replay[] = []): Promise<Judged> {
  const { envelope } = inputs;
  const schemaText = schemaOf(inputs);
  let review: Review;
  let open: ReadonlyMap<string, OpenFinding>;
  let stands: readonly string[];
  try {
    review = shaped(JSON.parse(schemaText), "review", text, path) as Review;
    open = await examined(root, envelope, review, path, earlier);
    const closed = closingOf(inputs, review, earlier, after);
    if (closed !== undefined && closed.problems.length > 0) throw new Stop(closed.problems.map((item) => ({ ...item, path })));
    stands = closed?.stands ?? [];
    open = settledOpen(open, earlier.previous.at(-1)?.open ?? [], stands, closed?.replays ?? after);
  } catch (error) {
    throw error instanceof Stop ? new Stop(error.problems) : error;
  }
  const logs = await readLogs();
  const seen = displayed({ logs, files: review.files, changed: await changedLines(root, envelope) });
  if ("problems" in seen) throw new Stop(seen.problems);
  const withdrawn = stands.map((id) => problem("REVIEW_WITHDRAW", `${id}: a high finding is withdrawn without a sound proof: it stays open`, 1));
  return { envelope, schemaText, review, open, withdrawn, logs, seen };
}

/** Keeps a record, its report, its logs and its schema, and writes its line. */
export async function writeRecord(journal: Journal, record: ReviewRecord, judged: Pick<Judged, "logs" | "schemaText">): Promise<void> {
  const { round, attempt, head } = record.envelope;
  const prefix = attemptPrefix({ round, attempt });
  const logs: Kept[] = [];
  for (const [index, log] of judged.logs.entries()) logs.push(await keep(journal.folder, `${prefix}log-${String(index + 1)}.jsonl`, log));
  await appendLine(journal, "record", {
    round,
    attempt,
    head,
    record: await keep(journal.folder, `${prefix}record.json`, `${JSON.stringify(record, null, 2)}\n`),
    report: await keep(journal.folder, `${prefix}report.txt`, reviewReport(record, record.result)),
    logs,
    schema: await keep(journal.folder, `${prefix}schema.json`, judged.schemaText),
  });
}

export interface ReviewInput {
  readonly target:
    | { readonly pr: number; readonly head: string }
    | {
        readonly trial: {
          readonly main: string;
          readonly head: string;
          readonly text: string;
          readonly title: string;
          readonly description: string;
          readonly from: { readonly pr: number } | { readonly branch: string };
        };
      };
  readonly model: string;
  readonly effort: string;
  readonly mode: string;
  readonly limits: Limits;
}

export interface ReviewOutcome {
  readonly record: ReviewRecord | null;
  readonly stopped: string | null;
  readonly stopped_by: "runner" | "review" | null;
  readonly sessions: readonly SessionSummary[];
  readonly cost_usd: number;
  readonly problems: readonly Problem[];
}

interface Run {
  readonly root: string;
  readonly input: ReviewInput;
  readonly ports: ReviewPorts;
  /** The folder of the journal; `undefined` in a trial, which has none. */
  readonly folder: string | undefined;
  readonly attempts: Attempt[];
  readonly sessions: SessionSummary[];
  /** The logs of the attempts that gave their file. */
  readonly logs: string[];
  /** The kept guarantees. */
  kept: readonly string[];
  joined: Review | null;
  first: Left | undefined;
  /** The commit of `main` of the first attempt: the clone and the envelope have the same merge base. */
  main: string | undefined;
  answered: string | null;
  inputs: ReviewInputs | undefined;
  /** The problems of the file of the last attempt. */
  faults: readonly Problem[];
  why: string | null;
  interrupted: boolean;
  /** A problem for each folder that stays in the box. */
  readonly stays: Problem[];
  /** The proofs run before the first session. */
  before: readonly Replay[] | undefined;
  readonly pass: 1 | 2;
  /** The guarantees of the first pass, for a second pass that gets them. */
  readonly guarantees: readonly string[] | undefined;
  readonly onLog: (log: string) => void;
}

/** The inputs of an attempt with these facts; in a trial they come from its target, else from the journal. */
async function attemptInputs(run: Run, journal: Journal | undefined, model: string, facts: string): Promise<{ readonly next: { readonly round: number; readonly attempt: number }; readonly inputs: ReviewInputs }> {
  const { root, input } = run;
  const settings = { model, effort: input.effort, mode: input.mode, limit_minutes: input.limits.minutes };
  const { target } = input;
  if ("trial" in target) {
    const next = { round: 1, attempt: run.attempts.length + 1 };
    const { main, head, text, title, description } = target.trial;
    const built = await buildReview({ root, pr: null, trial: true, main, head, text, title, description, facts, ...next, previous: [], answers: null, settings });
    return { next, inputs: sound<ReviewInputs>(built) };
  }
  if (journal === undefined) throw new Error("a review of a pull request has a journal");
  const { pull } = sound(await readPullRequest(root, target.pr, target.head));
  return nextInputs(root, journal, { pr: target.pr, head: target.head, title: pull.title, description: pull.body, facts, settings, main: run.main, replays: run.before });
}

async function fetchTrial(run: Run): Promise<void> {
  const { target } = run.input;
  if (!("trial" in target)) return;
  const { from } = target.trial;
  const ref = "pr" in from ? `refs/pull/${String(from.pr)}/head` : `refs/heads/${from.branch}`;
  const fetched = await git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/main:${MAIN}`, ref], run.root);
  if (fetched.code !== 0) throw stop("REVIEW_GIT", `cannot fetch the commits: ${gitFailure(fetched)}`);
}

interface Prepared {
  readonly folder: Folder | undefined;
  /** Why the box could not make the folder of the session. */
  readonly failure: string | undefined;
  readonly installed: boolean;
  readonly installFact: string;
  readonly versions: string | undefined;
}

/** A failure of the box, as against a refusal of the review. */
const reason = (error: unknown): string => {
  if (error instanceof Stop) throw error;
  return error instanceof Error ? error.message : String(error);
};

/** The folder of one session in the box: the clone, checked, and the installed copy for a review of code. */
async function prepareBox(run: Run, envelope: Envelope, forbidden: ReadonlySet<string>, made: (folder: Folder) => void): Promise<Prepared> {
  const { root, ports } = run;
  const commits = { head: envelope.head, base: envelope.merge_base };
  let folder: Folder | undefined;
  try {
    folder = await makeFolder(ports);
    made(folder);
    const pack = await commitPack(root, [commits.head, commits.base]);
    await cloneInto(ports, folder, "repo", pack, commits);
    const fault = cloneFault(await inspectClone(ports, folder), forbidden);
    if (fault !== undefined) throw stop(fault.code, fault.message);
    const versions = await toolVersions(ports, folder);
    if (envelope.review_kind !== "code") {
      return { folder, failure: undefined, installed: false, installFact: "No installed copy: this review is of documents.", versions };
    }
    await cloneInto(ports, folder, "installed", pack, commits);
    const failed = await installDependencies(ports, folder, await kernelFiles(root, "cli/box-install-main.ts"));
    const installFact = failed === undefined
      ? "A clone of the head with its dependencies is in ../installed, installed from its lockfile without install scripts."
      : `Nothing that needs the dependencies can be proved: the install failed. ${failed}`;
    return { folder, failure: undefined, installed: failed === undefined, installFact, versions };
  } catch (error) {
    const failure = reason(error);
    return { folder, failure, installed: false, installFact: `Nothing that needs the dependencies can be proved: ${failure}`, versions: undefined };
  }
}

/** What the gate records of the head say; `undefined` when one of its lines is not a gate record. */
async function gateFact(root: string, envelope: Envelope): Promise<string | undefined> {
  const records = gateRecords((await blobText(root, envelope.head, GATES_FILE)) ?? "");
  if (records === undefined) return undefined;
  const gates = lastGates(records, changedRequests(envelope.changed_files.map((file) => file.path)));
  const texts = new Map<string, string>();
  for (const path of new Set(gates.flatMap((gate) => Object.keys(gate.fingerprints)))) {
    const text = await blobText(root, envelope.head, path);
    if (text !== undefined) texts.set(path, text);
  }
  return gateState(gates, texts);
}

async function collectFacts(run: Run, envelope: Envelope, box: Prepared): Promise<string> {
  const { root, ports } = run;
  const rules = sound(await loadSecretRules(root)).rules;
  const at = (): string => ports.now().toISOString();
  const facts: Collected[] = [];
  const add = (name: string, command: string, value: string | undefined, absent = "the command failed"): void => {
    facts.push({ name, command, at: at(), result: value === undefined ? { absent } : { value } });
  };
  add("title", "gh pr view", envelope.title);
  const range = `${envelope.merge_base}..${envelope.head}`;
  const log = await git(["--no-replace-objects", "log", "--format=%h %s", range, "--"], root);
  add("commits", `git log --format='%h %s' ${range}`, log.code === 0 ? log.stdout : undefined);
  // A trial gets the facts that git alone gives: what GitHub says now could tell how a case ended.
  if (!("trial" in run.input.target)) {
    const checks = `repos/{owner}/{repo}/commits/${envelope.head}/check-runs?per_page=100`;
    add("checks of the head", `gh api --paginate ${checks}`, await ghText(root, ["api", checks, "--paginate", "--jq", '.check_runs[] | "\\(.name): \\(.status) \\(.conclusion)"']));
    const listed = await ghText(root, ["pr", "list", "--state", "open", "--limit", "100", "--json", "number,title,files"]);
    add("open pull requests on the same files", "gh pr list --state open --json number,title,files", listed === undefined ? undefined : overlapping(listed, envelope));
  }
  add("versions of the tools", "git, node, pnpm --version in the box", box.versions, box.failure);
  add("installed copy", "node box-install-main.ts", box.installFact);
  add("gate records", `git show ${envelope.head}:${GATES_FILE}`, await gateFact(root, envelope), `${GATES_FILE} of the head has a line that is not a gate record`);
  if (run.folder !== undefined) {
    const past = await withdrawnFact(dirname(run.folder), envelope.changed_files.map((file) => file.path), at());
    if (tellsSomething(past.value)) add(past.name, past.command, past.value);
  }
  return factsText(facts, (text) => maskSecrets(text, rules).text);
}

interface ListedPull {
  readonly number: number;
  readonly title: string;
  readonly files: readonly { readonly path: string }[];
}

function overlapping(listed: string, envelope: Envelope): string | undefined {
  const changed = new Set(envelope.changed_files.map((file) => file.path));
  try {
    const found = (JSON.parse(listed) as readonly ListedPull[]).filter((pull) => pull.number !== envelope.pr && pull.files.some((file) => changed.has(file.path)));
    return found.length === 0 ? "none" : found.map((pull) => `#${String(pull.number)} ${pull.title}`).join("\n");
  } catch {
    return undefined;
  }
}

/** `input/`: the files of `prepare`, the lint and, for a session that continues, what is left. */
async function sessionInput(run: Run, folder: Folder, inputs: ReviewInputs, left: Left): Promise<{ readonly input: Map<string, Uint8Array>; readonly start: Uint8Array }> {
  const input = new Map(inputs.files);
  const json = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  if (run.attempts.length > 0) {
    const start = JSON.parse(Buffer.from(input.get("start.json") ?? new Uint8Array()).toString("utf8")) as Review;
    input.set("start.json", json(continuedStart(start, run.joined, left)));
    input.set("left.json", json(left));
    if (run.joined !== null) input.set("joined.json", json(run.joined));
  }
  if (run.guarantees !== undefined && run.attempts.length === 0) input.set("guarantees-before.json", json(run.guarantees));
  if (run.kept.length > 0) {
    input.set("guarantees-kept.json", json(run.kept));
    input.set("description.md", Buffer.from(inputs.description));
  }
  for (const [name, bytes] of await kernelFiles(run.root, "cli/review-lint-main.ts")) input.set(`lib/${name}`, bytes);
  const entry = posix.join(folder.path, "input/lib/src/cli/review-lint-main.ts").replaceAll("'", "'\\''");
  const fx = `#!/bin/sh\nif [ "$1 $2" = "review lint" ]; then shift 2; exec node '${entry}' "$@"; fi\necho "only fx review lint is here" >&2\nexit 2\n`;
  input.set("bin/fx", Buffer.from(fx));
  return { input, start: input.get("start.json") ?? new Uint8Array() };
}

interface Session {
  readonly state: SessionState;
  readonly model: string | null;
  readonly cost_usd: number | null;
  readonly why: string | null;
  readonly log: string;
  readonly findings: string | undefined;
  /** The list kept during this session. */
  readonly listed: readonly string[];
}

const notStarted = (why: string): Session => ({ state: "failed", model: null, cost_usd: 0, why, log: "", findings: undefined, listed: [] });

function reviewOf(inputs: ReviewInputs, findings: string | undefined): Review | null {
  try {
    const checked = conform(JSON.parse(schemaOf(inputs)), "review", JSON.parse(findings ?? ""));
    return "problems" in checked ? null : (checked.value as Review);
  } catch {
    return null;
  }
}

async function session(run: Run, box: Prepared, inputs: ReviewInputs, model: string, left: Left, prefix: string): Promise<Session> {
  const { ports, input: { effort, limits }, folder: kept } = run;
  const { folder } = box;
  if (folder === undefined || box.failure !== undefined) return notStarted(box.failure ?? "there is no folder in the box");
  let listed: readonly string[] = [];
  const look = async (send: boolean): Promise<void> => {
    if (run.kept.length > 0 || run.interrupted) return;
    const list = guaranteeList((await writtenText(ports, folder, "guarantees.json")) ?? "");
    if (list === undefined) return;
    if (kept !== undefined) await keep(kept, `${prefix}guarantees.json`, `${JSON.stringify(list)}\n`);
    // Kept only once it is sent, so that a delivery that failed is done again.
    if (send) await putInput(ports, folder, "description.md", inputs.description);
    listed = list;
    run.kept = list;
  };
  try {
    const { input, start } = await sessionInput(run, folder, inputs, left);
    await putSession(ports, folder, input, start);
    if (run.interrupted) return notStarted(SIGNAL);
    const paths = {
      repo: posix.join(folder.path, "repo"),
      input: posix.join(folder.path, "input"),
      cwd: posix.join(folder.path, "cwd"),
      tmp: posix.join(folder.path, "tmp"),
      home: folder.home,
      installed: box.installed ? posix.join(folder.path, "installed") : undefined,
    };
    const command = sessionCommand({ model, effort, session_usd: limits.session_usd }, paths);
    // A look that fails is done again: the end of the session says whether the box answers.
    const ended = await runSession(ports, folder, command, limits.minutes, () => look(true).catch(() => undefined));
    let findings: string | undefined;
    let lost: string | undefined;
    try {
      await look(false);
      findings = await writtenText(ports, folder, "findings.json");
    } catch (error) {
      lost = reason(error);
    }
    const review = reviewOf(inputs, findings);
    const end = sessionState({ ...ended, model, not_reviewed: unreadCount(left, review) });
    const state: Pick<Session, "state" | "why"> = lost === undefined ? end : { state: "failed", why: lost };
    return { ...end, ...state, log: ended.log, findings, listed };
  } catch (error) {
    return notStarted(reason(error));
  }
}

/** Looks at the file of a session, joins it when it is given, and says what is left. */
async function attempted(run: Run, inputs: ReviewInputs, model: string, left: Left, number: number, ended: Session): Promise<void> {
  const { envelope } = inputs;
  const state: SessionState = run.interrupted ? "failed" : ended.state;
  const previous = run.folder === undefined ? [] : earlierRecords(await journalOf(run.folder));
  let gave = false;
  run.faults = [];
  if (state === "finished" || state === "unfinished" || state === "ceiling") {
    try {
      const review = shaped(JSON.parse(schemaOf(inputs)), "review", ended.findings ?? "", "findings.json") as Review;
      const earlier = { previous, answers: answersOf(inputs) };
      await examined(run.root, envelope, review, "findings.json", earlier);
      const closed = closingOf(inputs, review, earlier)?.problems ?? [];
      if (closed.length > 0) throw new Stop(closed);
      const unkept = state === "finished" ? keptGuaranteeProblems(ended.listed, review) : [];
      if (unkept.length > 0) run.faults = unkept;
      else if (gives(state, left, review)) {
        gave = true;
        run.joined = run.joined === null ? review : joinReviews(run.joined, review, (previous.at(-1)?.open ?? []).map((item) => item.finding));
        run.logs.push(ended.log);
        run.answered = ended.model;
      }
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      run.faults = error.problems;
    }
  }
  const first = run.first ?? left;
  run.why = run.interrupted ? SIGNAL : ended.why;
  run.sessions.push({ pass: run.pass, attempt: number, state, cost_usd: ended.cost_usd, model: ended.model });
  run.attempts.push({ attempt: number, state, model, cost_usd: ended.cost_usd, gave, left: leftAfter({ first, joined: run.joined, state, kept: run.kept }) });
}

/** Removes the folder, in two tries. Says whether it is gone. */
async function removed(ports: ReviewPorts, folder: Folder): Promise<boolean> {
  for (let tries = 1; tries <= REMOVE_TRIES; tries += 1) {
    const gone = await removeFolder(ports, folder).then(() => true, () => false);
    if (gone) return true;
  }
  return false;
}

/** The commits of the run, and whether the proofs need an installed copy; a lockfile of the head says so when it is not given. */
export interface ProofsInput {
  readonly base: string;
  readonly head: string;
  readonly proofs: readonly ReplayProof[];
  readonly install?: boolean;
}

const OUTPUT_TAIL = 2000;

/** Runs each proof on the head, without a session and without the journal. A proof that the box could not run has no entry. */
async function proofsRun(root: string, { base, head, proofs, install }: ProofsInput, ports: ReviewPorts, stopped: () => boolean): Promise<{ readonly replays: Replay[]; readonly left: string | undefined }> {
  const replays: Replay[] = [];
  if (proofs.length === 0) return { replays, left: undefined };
  const rules = sound(await loadSecretRules(root)).rules;
  const kept = (run: ReplayRun): ReplayRun => ({ ...run, output: Array.from(maskSecrets(run.output, rules).text).slice(-OUTPUT_TAIL).join("") });
  let folder: Folder | undefined;
  let left: string | undefined;
  try {
    folder = await makeFolder(ports);
    const pack = await commitPack(root, [head, base]);
    await cloneInto(ports, folder, "repo", pack, { head, base });
    if (install ?? (await blobText(root, head, "pnpm-lock.yaml")) !== undefined) {
      await cloneInto(ports, folder, "installed", pack, { head, base });
      // Without it, the clone is copied.
      await installDependencies(ports, folder, await kernelFiles(root, "cli/box-install-main.ts"));
    }
    await ports.put(folder.path, new Map([["base", Buffer.from(base)]]));
    for (const { id, print, purpose, requests } of proofs) {
      if (stopped()) break;
      try {
        const [first, second] = (await ports.replay(folder.path, requests)).map(kept);
        if (first === undefined) continue;
        const other = second ?? null;
        replays.push({ id, print, head, purpose, on_head: first, on_other: other, accepted: proofAccepted(purpose, first, other) });
      } catch (error) {
        reason(error);
      }
    }
  } catch (error) {
    reason(error);
  } finally {
    if (folder !== undefined && !(await removed(ports, folder))) left = folder.path;
  }
  return { replays, left };
}

export async function replayProofs(root: string, input: ProofsInput, ports: ReviewPorts): Promise<readonly Replay[]> {
  return (await proofsRun(root, input, ports, () => false)).replays;
}

const leftProblem = (path: string): Problem => problem("REVIEW_LEFT", `the folder ${path} of the review stays in the box; remove it by hand`, 1);

/** Only code of this repository is run: looked at before the session, and again right before the first run. */
async function ownCode(root: string, target: ReviewInput["target"]): Promise<void> {
  if (!("trial" in target)) {
    sound(await readPullRequest(root, target.pr, target.head));
    return;
  }
  const { head, from } = target.trial;
  const foreign = (why: string): Stop => stop("REVIEW_FOREIGN", `${why}: the factory runs nothing for such a change`);
  const ref = "pr" in from ? `refs/pull/${String(from.pr)}/head` : `refs/heads/${from.branch}`;
  if ("pr" in from) {
    const printed = await ghText(root, ["pr", "view", String(from.pr), "--json", "title,body,state,baseRefName,headRefOid,isCrossRepository"]);
    const pull = printed === undefined ? undefined : parsedPull(printed);
    if (pull === undefined) throw foreign(`gh cannot read the pull request ${String(from.pr)}`);
    // Its state and its head of now do not matter to a trial.
    const problems = pullProblems({ ...pull, state: "OPEN", baseRefName: "main" }, pull.headRefOid);
    if (problems.length > 0) throw new Stop(problems);
  }
  const listed = await git(["ls-remote", "origin", ref], root);
  const tip = listed.stdout.split("\t")[0] ?? "";
  // The pull request may have moved since the last fetch: without its tip, git cannot say what it holds.
  if ("pr" in from) await git(["fetch", "--quiet", "--no-tags", "origin", ref], root);
  const commit = (await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${head}^{commit}`], root)).stdout.trim();
  const own = "pr" in from ? (await git(["merge-base", "--is-ancestor", commit, tip], root)).code === 0 : commit === tip;
  if (listed.code !== 0 || tip === "" || commit === "" || !own) throw foreign(`${head} is not a commit of ${ref}`);
}

/** The proofs on the head of an envelope, when there are any: the code is looked at again first. */
async function proofsOf(run: Run, envelope: Envelope, proofs: readonly ReplayProof[]): Promise<readonly Replay[]> {
  if (proofs.length === 0 || run.interrupted) return [];
  await ownCode(run.root, run.input.target);
  const stop = (): void => {
    run.interrupted = true;
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, stop);
  try {
    const input = { base: envelope.merge_base, head: envelope.head, proofs, install: hasCode(envelope.changed_files) };
    const { replays, left } = await proofsRun(run.root, input, run.ports, () => run.interrupted);
    if (left !== undefined) run.stays.push(leftProblem(left));
    return replays;
  } finally {
    for (const signal of signals) process.off(signal, stop);
  }
}

/** Before a session of round 2 or later: the proofs never run, on their head, then the accepted ones of the corrections. */
async function proofsBefore(run: Run, inputs: ReviewInputs): Promise<readonly Replay[]> {
  const { envelope } = inputs;
  if (run.folder === undefined || envelope.round === 1) return [];
  const previous = earlierRecords(await journalOf(run.folder));
  const open = previous.at(-1)?.open ?? [];
  const earlier = previous.flatMap((record) => record.replays ?? []);
  const written = new Map(previous.map((record) => [record.envelope.round, record.envelope.head]));
  const ran: Replay[] = [];
  for (const [head, proofs] of neverRun(open, written, earlier)) {
    // The merge base is that of the old head: the correction may have merged `main`.
    const then = previous.find((record) => record.envelope.head === head)?.envelope;
    if (then !== undefined) ran.push(...(await proofsOf(run, then, proofs)));
  }
  const corrections = correctionProofs(open, answersOf(inputs), [...earlier, ...ran], envelope.head);
  return [...ran, ...(await proofsOf(run, envelope, corrections))];
}

/** After the sessions: the proofs of the new findings and of the withdrawals, on this head. */
async function proofsAfter(run: Run, inputs: ReviewInputs, review: Review, previous: readonly ReviewRecord[]): Promise<readonly Replay[]> {
  const { envelope } = inputs;
  const found = review.findings.flatMap((finding) => findingProof(finding) ?? []);
  const earlier = [...previous.flatMap((record) => record.replays ?? []), ...(run.before ?? [])];
  const withdrawals = withdrawalProofs(previous.at(-1)?.open ?? [], review.rechecks ?? [], earlier);
  return proofsOf(run, envelope, [...found, ...withdrawals]);
}

/** One attempt: the folder in the box, the lines of the journal around the session, and what it gave. */
async function attempt(run: Run, model: string, given: Left | undefined): Promise<void> {
  const { root, ports, folder: kept } = run;
  const forbidden = sound(await forbiddenObjects(root)).objects;
  const journal = async (): Promise<Journal | undefined> => (kept === undefined ? undefined : journalOf(kept));
  const probe = await attemptInputs(run, await journal(), model, factsText([], (text) => text));
  run.main ??= probe.inputs.envelope.main;
  run.before ??= await proofsBefore(run, probe.inputs);

  let made: Folder | undefined;
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  let removing: Promise<boolean> | undefined;
  const remove = (): Promise<boolean> => {
    if (made !== undefined) removing ??= removed(ports, made);
    return removing ?? Promise.resolve(true);
  };
  const interrupt = (): void => {
    run.interrupted = true;
    void remove();
  };
  for (const signal of signals) process.on(signal, interrupt);
  try {
    const box = await prepareBox(run, probe.inputs.envelope, forbidden, (folder) => (made = folder));
    const facts = await collectFacts(run, probe.inputs.envelope, box);
    const write = async (held: Journal | undefined) => {
      const built = await attemptInputs(run, held, model, facts);
      if (held !== undefined) await writeAttempt(held, built.next, built.inputs);
      return built;
    };
    const { next, inputs } = kept === undefined ? await write(undefined) : await writingWhenFree(kept, write);
    const left = given ?? firstLeft(inputs.envelope.files_to_cover, inputs.envelope.targets, earlierRecords((await journal()) ?? emptyJournal).at(-1), answersOf(inputs));
    run.first ??= left;
    run.inputs = inputs;

    const prefix = attemptPrefix(next);
    const ended = await session(run, box, inputs, model, left, prefix);
    run.onLog(ended.log);
    if (kept !== undefined) {
      await keep(kept, `${prefix}session.jsonl`, ended.log);
      if (ended.findings !== undefined) await keep(kept, `${prefix}findings.json`, ended.findings);
    }
    await attempted(run, inputs, model, left, next.attempt, ended);
    if (kept !== undefined) {
      const { state, cost_usd } = run.attempts.at(-1) ?? { state: "failed", cost_usd: 0 };
      await writingWhenFree(kept, async (held) => {
        await appendLine(held, "attempt-end", { ...next, state, cost_usd, model: ended.model });
        return {};
      });
    }
  } finally {
    // After a signal, a step of the preparation may have made a part of the folder again.
    await removing;
    removing = undefined;
    if (!(await remove())) run.stays.push(leftProblem(made?.path ?? ""));
    for (const signal of signals) process.off(signal, interrupt);
  }
}

const emptyJournal: Journal = { folder: "", entries: [], files: new Map(), ended: true, previous: null };

const BUSY_TRIES = 120;

/** `writing`, after the command that holds the lock is done, for one minute at most. */
async function writingWhenFree<T extends object>(folder: string, write: (journal: Journal) => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    const done = await locked(folder, async () => write(await journalOf(folder)));
    const busy = "problems" in done && done.problems.some((item) => item.code === "REVIEW_BUSY");
    if (!busy || tries === BUSY_TRIES) return sound<T>(done);
    await wait(500);
  }
}

/** A session of a trial that says no cost counts for its limit, so a comparison reaches its amount. */
const spent = ({ input, sessions }: Run): number => {
  const unsaid = "trial" in input.target ? input.limits.session_usd : 0;
  return sessions.reduce((sum, item) => sum + (item.cost_usd ?? unsaid), 0);
};

const unrecorded = (run: Run, stopped: string | null, by: "runner" | "review", problems: readonly Problem[]): ReviewOutcome => ({
  record: null,
  stopped,
  stopped_by: by,
  sessions: run.sessions,
  cost_usd: spent(run),
  problems: [...problems, ...run.stays],
});

interface Recorded {
  readonly record: ReviewRecord;
  readonly withdrawn: readonly Problem[];
}

/** The record of the joined file, checked as a whole, written when the pull request and the journal have not moved; `undefined` after a signal during its proofs. */
async function recordOf(run: Run): Promise<Recorded | undefined> {
  const { root, input: { target }, folder: kept, inputs, joined, logs } = run;
  if (inputs === undefined || joined === null) throw stop("REVIEW_FILE", "no session gave a file");
  const previous = kept === undefined ? [] : earlierRecords(await journalOf(kept));
  const after = await proofsAfter(run, inputs, joined, previous);
  if (run.interrupted) return undefined;
  const judged = await judge(root, inputs, JSON.stringify(joined), "joined.json", () => Promise.resolve(logs), { previous, answers: answersOf(inputs) }, after);
  const { envelope, review, open, withdrawn, seen } = judged;
  const replays = [...(run.before ?? []), ...after];
  const asked = { format: 1, envelope, review, open: [...open.values()], seen, made_by: "run", sessions: run.sessions, replays, model: run.answered } as const;
  const computed = decide({ envelope, review, open, seen, decisions: [], previous });
  if (kept === undefined || "trial" in target) return { record: { ...asked, result: computed }, withdrawn };
  sound(await readPullRequest(root, target.pr, target.head));
  return writingWhenFree(kept, async (journal) => {
    const last = journal.entries.findLast((entry) => entry.kind === "attempt");
    const recorded = journal.entries.some((entry) => entry.kind === "record" && entry.round === envelope.round);
    if (recorded || last?.round !== envelope.round || last.attempt !== envelope.attempt) {
      throw stop("REVIEW_ATTEMPT", "another attempt or record was written during the run");
    }
    const record: ReviewRecord = { ...asked, result: resultOfNew({ ...asked, result: computed }, journal.entries) };
    await writeRecord(journal, record, judged);
    return { record, withdrawn };
  });
}

/** The sessions of one pass: how it ends without a record, else why it stopped with its file given. */
async function onePass(run: Run): Promise<{ readonly outcome: ReviewOutcome } | { readonly stopped: string | null }> {
  let next: { readonly model: string; readonly left: Left | undefined } = { model: run.input.model, left: undefined };
  for (;;) {
    await attempt(run, next.model, next.left);
    const step = nextAttempt(run.attempts, run.input.limits, "trial" in run.input.target);
    if ("start" in step && !run.interrupted) {
      next = step.start;
      continue;
    }
    const stopped = "stop" in step ? [step.stop, run.why].filter((text) => text !== null).join(": ") : null;
    const last = run.attempts.at(-1)?.state;
    if (run.interrupted || (stopped !== null && !recordsAfterStop(run.attempts))) {
      const limit = last !== "declined" && last !== "failed";
      const unusable = last === "finished" && run.attempts.at(-1)?.gave === false;
      const problems = unusable || !limit || run.joined === null ? run.faults : await joinedProblems(run);
      return { outcome: unrecorded(run, stopped ?? run.why, run.interrupted || last === "failed" ? "runner" : "review", problems) };
    }
    // In a trial, a refused file is a result of the review text, and no second pass follows it.
    const faults = "trial" in run.input.target ? await joinedProblems(run) : [];
    if (faults.length > 0) return { outcome: unrecorded(run, faults.map(problemText).join("; "), "review", faults) };
    return { stopped };
  }
}

async function outcomeOf(run: Run, stopped: string | null): Promise<ReviewOutcome> {
  const recorded = await recordOf(run);
  if (recorded === undefined) return unrecorded(run, SIGNAL, "runner", []);
  const { record, withdrawn } = recorded;
  return { record, stopped, stopped_by: null, sessions: run.sessions, cost_usd: spent(run), problems: [...withdrawn, ...run.stays] };
}

async function sessions(run: Run): Promise<ReviewOutcome> {
  const first = await onePass(run);
  if ("outcome" in first) return first.outcome;
  if (run.input.mode === "one") return outcomeOf(run, first.stopped);
  // The sessions and the folders that stay are those of both passes; all else starts again.
  const second: Run = {
    ...run, pass: 2, attempts: [], logs: [], kept: [], joined: null, first: undefined, answered: null, inputs: undefined, faults: [], why: null,
    guarantees: run.input.mode === "second-pass" ? (run.joined?.guarantees ?? []).map((item) => item.guarantee) : undefined,
  };
  const other = await onePass(second);
  if ("outcome" in other) return other.outcome;
  if (run.joined === null || second.joined === null) throw stop("REVIEW_FILE", "a pass gave no file");
  const both: Run = { ...run, joined: joinReviews(run.joined, second.joined, []), logs: [...run.logs, ...second.logs], answered: second.answered ?? run.answered };
  const stopped = [first.stopped, other.stopped].filter((text) => text !== null).join("; ") || null;
  const problems = await joinedProblems(both);
  if (problems.length > 0) return unrecorded(both, problems.map(problemText).join("; "), "review", problems);
  return outcomeOf(both, stopped);
}

async function joinedProblems(run: Run): Promise<readonly Problem[]> {
  const { root, inputs, joined, folder, logs } = run;
  if (inputs === undefined || joined === null) return [];
  const previous = folder === undefined ? [] : earlierRecords(await journalOf(folder));
  try {
    await judge(root, inputs, JSON.stringify(joined), "joined.json", () => Promise.resolve(logs), { previous, answers: answersOf(inputs) });
    return [];
  } catch (error) {
    if (error instanceof Stop) return error.problems;
    throw error;
  }
}

/** The whole of one review: its sessions, the check of the joined file and its record. */
export async function runReview(root: string, input: ReviewInput, ports: ReviewPorts, onLog: (log: string) => void = () => undefined): Promise<ReviewOutcome> {
  const run: Run = {
    root, input, ports, folder: undefined, attempts: [], sessions: [], logs: [], kept: [], joined: null, first: undefined, main: undefined,
    answered: null, inputs: undefined, faults: [], why: null, interrupted: false, stays: [], before: undefined,
    pass: 1, guarantees: undefined, onLog,
  };
  // Until a decision, only a trial of a comparison has two passes.
  const modes: readonly string[] = "trial" in input.target ? MODES : ["one"];
  if (!modes.includes(input.mode)) return unrecorded(run, null, "runner", [problem("REVIEW_MODE", "the mode of the review of a pull request is `one`", 1)]);
  try {
    const { target } = input;
    const folder = "trial" in target ? undefined : sound(await pullFolder(process.env["FX_REVIEW_RECORDS"], target.pr)).folder;
    const started: Run = { ...run, folder };
    try {
      await fetchTrial(started);
      if ("trial" in target) await ownCode(root, target);
      return await sessions(started);
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      return unrecorded(started, error.problems.map(problemText).join("; "), "runner", error.problems);
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    return unrecorded(run, null, "runner", error.problems);
  }
}

/** The settings and limits of a run on a pull request, from `origin/main`; nothing is prepared before they are read. */
export async function runInput(root: string, pr: number, head: string): Promise<ReviewInput> {
  const folder = sound(await pullFolder(process.env["FX_REVIEW_RECORDS"], pr)).folder;
  const { pull } = sound(await readPullRequest(root, pr, head));
  const text = (await blobText(root, MAIN, PROJECT)) ?? "";
  let section: unknown;
  try {
    section = (parse(text) as { readonly review?: unknown } | null)?.review;
  } catch {
    throw stop("REVIEW_SETTINGS", `${PROJECT} of origin/main is not valid YAML`);
  }
  const documents = sound(reviewSettings(section, "documents"));
  const code = sound(reviewSettings(section, "code"));
  const facts = factsText([], (value) => value);
  const { inputs } = await nextInputs(root, await journalOf(folder), { pr, head, title: pull.title, description: pull.body, facts, settings: null });
  const [own, other] = inputs.envelope.review_kind === "code" ? [code, documents] : [documents, code];
  const { model, effort, minutes, session_usd, total_usd } = own;
  const limits = { minutes, session_usd, total_usd, other_model: other.model === model ? null : other.model };
  return { target: { pr, head }, model, effort, mode: "one", limits };
}
