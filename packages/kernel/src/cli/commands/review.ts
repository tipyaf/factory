import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { examine, type ReadVersion } from "../../check/review-examine.ts";
import {
  answerProblems,
  answersFor,
  decisionProblems,
  findingPrint,
  lastRecord,
  nextReview,
  openAttempt,
  resultOfNew,
  stateNow,
  type AttemptEntry,
  type DecisionAsk,
  type JournalAnswer,
  type Kept,
} from "../../check/review-journal.ts";
import { conform, type Answers, type Envelope, type OpenFinding, type Review, type ReviewRecord, type ReviewResult, type Seen } from "../../check/review-shape.ts";
import { hunkLines, namedTexts, textLines } from "../../check/review-subject.ts";
import { blockingLines, decide, displayed, harmless, reviewReport, verdictLine, type ChangedLines } from "../../check/review-verdict.ts";
import { declaredActor } from "../../gate/override.ts";
import { blobText, buildReview, changeDiff, SCHEMA_PATH, type BuildInput, type ReviewInputs } from "../../loop/review-inputs.ts";
import { appendLine, keep, loadJournal, locked, pullFolder, type Journal } from "../../loop/review-journal.ts";
import { commitsBetween, fetchMissing, MAIN, readPullRequest } from "../../loop/review-pull.ts";
import { isEntry } from "../../loop/util.ts";
import { problem } from "../../spec/common.ts";
import type { Problem } from "../../spec/read.ts";
import type { Actor } from "../../state/records.ts";
import { commandActor } from "../actor.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const REVIEW_LIMIT = 2 * 1024 * 1024;
const BUILD = "--main <commit> --head <commit> --title <text> --description <file> --facts <file> [--text <commit>]";
const USAGE = [
  `usage: fx review prepare --trial ${BUILD} --out <new folder>`,
  "       fx review lint --repo <clone> --input <folder> --review <file>",
  `       fx review check --trial ${BUILD} --envelope <sha256> --review <file> [--log <file>]... [--record <new file>] [--report <new file>]`,
  "       fx review prepare --pr <n> --head <sha> --facts <file> --out <new folder>",
  "       fx review check --pr <n> --head <sha> --review <file> --log <file>",
  "       fx review answer --pr <n> --head <sha> --file <file>",
  "       fx review accept --pr <n> --head <sha> --finding <id> --print <fingerprint> --changed-by-me yes|no --reason <text>",
  "       fx review decide --pr <n> --head <sha> (--finding <id> --print <fingerprint> | --file <path> | --one-more-round) --name <name> --reason <text>",
  "       fx review status --pr <n> [--head <sha>]",
  "",
].join("\n");

const OPTIONS = {
  trial: { type: "boolean" },
  main: { type: "string" },
  head: { type: "string" },
  title: { type: "string" },
  description: { type: "string" },
  facts: { type: "string" },
  text: { type: "string" },
  out: { type: "string" },
  repo: { type: "string" },
  input: { type: "string" },
  review: { type: "string" },
  envelope: { type: "string" },
  log: { type: "string", multiple: true },
  record: { type: "string" },
  report: { type: "string" },
  pr: { type: "string" },
  file: { type: "string" },
  finding: { type: "string" },
  print: { type: "string" },
  "changed-by-me": { type: "string" },
  reason: { type: "string" },
  name: { type: "string" },
  "one-more-round": { type: "boolean" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

/** A reason to stop: its problems and the exit code. */
class Stop extends Error {
  readonly problems: readonly Problem[];
  readonly exit: number;
  constructor(problems: readonly Problem[], exit: number = EXIT.usage) {
    super("review stopped");
    this.problems = problems;
    this.exit = exit;
  }
}

const stop = (code: string, message: string): Stop => new Stop([problem(code, message, 1)]);

type TextOption = { [Name in keyof Values]-?: NonNullable<Values[Name]> extends string ? Name : never }[keyof Values];

function required(values: Values, name: TextOption): string {
  const value = values[name];
  if (value === undefined) throw stop("REVIEW_USAGE", `--${name} is missing`);
  return value;
}

async function inputText(path: string, code = "REVIEW_INPUT"): Promise<string> {
  return readFile(path, "utf8").catch(() => {
    throw stop(code, `cannot read ${path}`);
  });
}

/** The file of the reviewer: a plain file, not a link, of at most 2 MiB. */
async function reviewerText(path: string): Promise<string> {
  const refused = stop("REVIEW_FILE", `${path} is absent, a link, not a plain file, or above 2 MiB`);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => {
    throw refused;
  });
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > REVIEW_LIMIT) throw refused;
    const bytes = await handle.readFile();
    if (bytes.length > REVIEW_LIMIT) throw refused;
    return bytes.toString("utf8");
  } finally {
    await handle.close();
  }
}

function parsedJson(text: string, path: string, exit: number = EXIT.usage): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Stop([{ ...problem("REVIEW_SHAPE", "the file is not JSON", 1), path }], exit);
  }
}

function shaped(schema: unknown, name: string, text: string, path: string): unknown {
  const checked = conform(schema, name, parsedJson(text, path, EXIT.problems));
  if ("problems" in checked) throw new Stop(checked.problems.map((item) => ({ ...item, path })), EXIT.problems);
  return checked.value;
}

interface Earlier {
  readonly previous: readonly ReviewRecord[];
  readonly answers: Answers | null;
}

/**
 * The record of an earlier round. `prepare` has read it with the schema of its own round, and the schema of this round
 * may ask for other keys: only the parts that `examine` reads are looked at.
 */
function earlierRecord(text: string, path: string, round: number): ReviewRecord {
  let value: Partial<ReviewRecord> | null = null;
  try {
    value = JSON.parse(text) as Partial<ReviewRecord> | null;
  } catch {
    // Not JSON is no record either.
  }
  if (value?.envelope?.round !== round || !Array.isArray(value.open) || !Array.isArray(value.review?.files)) {
    throw stop("REVIEW_INPUT", `${path} is not the record of round ${String(round)}`);
  }
  return value as ReviewRecord;
}

/** The earlier records, oldest first, and the answers, as `prepare` wrote them in the folder. */
async function earlierRounds(folder: string, schema: unknown, envelope: Envelope): Promise<Earlier> {
  if (envelope.round === 1) return { previous: [], answers: null };
  const names = (await readdir(folder)).flatMap((name) => /^previous-(\d+)\.json$/.exec(name)?.[1] ?? []);
  if (names.length === 0) throw stop("REVIEW_INPUT", `${folder} has no record of an earlier round`);
  const previous: ReviewRecord[] = [];
  for (const round of names.map(Number).sort((left, right) => left - right)) {
    const path = join(folder, `previous-${String(round)}.json`);
    previous.push(earlierRecord(await inputText(path), path, round));
  }
  if (envelope.answers_sha256 === null) return { previous, answers: null };
  const path = join(folder, "answers.json");
  return { previous, answers: shaped(schema, "answers", await inputText(path), path) as Answers };
}

/** The problems of `examine` and the findings still open, with the texts of both versions read from the repository. */
async function examined(root: string, envelope: Envelope, review: Review, path: string, earlier: Earlier): Promise<ReadonlyMap<string, OpenFinding>> {
  const texts = new Map<string, readonly string[]>();
  for (const { version, file } of namedTexts(review)) {
    const text = await blobText(root, version === "head" ? envelope.head : envelope.merge_base, file);
    if (text !== undefined) texts.set(`${version}\0${file}`, textLines(text));
  }
  const read: ReadVersion = (version, file) => texts.get(`${version}\0${file}`);
  const result = examine({ envelope, review, ...earlier, read });
  if (result.problems.length > 0) throw new Stop(result.problems.map((item) => ({ ...item, path })), EXIT.problems);
  return result.open;
}

async function built(values: Values): Promise<ReviewInputs> {
  const input: BuildInput = {
    root: process.cwd(),
    pr: null,
    trial: true,
    main: required(values, "main"),
    head: required(values, "head"),
    text: values.text ?? null,
    title: required(values, "title"),
    description: await inputText(required(values, "description")),
    facts: await inputText(required(values, "facts")),
    round: 1,
    attempt: 1,
    previous: [],
    answers: null,
    settings: null,
  };
  const result = await buildReview(input);
  if ("problems" in result) throw new Stop(result.problems);
  return result;
}

const envelopeSha = (inputs: ReviewInputs): string =>
  createHash("sha256").update(inputs.files.get("envelope.json") ?? new Uint8Array()).digest("hex");

interface Done {
  readonly exit: number;
  readonly text: string;
  readonly keys: Readonly<Record<string, unknown>>;
  /** The output is printed already. */
  readonly printed?: boolean;
}

async function prepare(values: Values): Promise<Done> {
  const out = resolve(required(values, "out"));
  const inputs = await built(values);
  await writeFolder(out, inputs);
  const sha = envelopeSha(inputs);
  return { exit: EXIT.ok, text: `${sha}\n`, keys: { envelope_sha256: sha, round: 1, attempt: 1 } };
}

async function lint(values: Values): Promise<Done> {
  const [root, folder, path] = [required(values, "repo"), required(values, "input"), required(values, "review")];
  const text = await reviewerText(path);
  let schema: unknown;
  let envelope: unknown;
  try {
    schema = JSON.parse(await inputText(join(folder, "findings.schema.json")));
    envelope = JSON.parse(await inputText(join(folder, "envelope.json")));
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw stop("REVIEW_INPUT", `a file of ${folder} is not JSON`);
  }
  const checked = conform(schema, "envelope", envelope);
  if ("problems" in checked) throw new Stop(checked.problems);
  const review = shaped(schema, "review", text, path) as Review;
  const read = checked.value as Envelope;
  await examined(root, read, review, path, await earlierRounds(folder, schema, read));
  const unread = review.files.filter((file) => file.read === "not_reviewed").length;
  return { exit: EXIT.ok, text: `valid, ${String(unread)} files not reviewed\n`, keys: { not_reviewed: unread } };
}

/** The session can write in the folder of the review: no input of the check comes from there. */
async function outsideSession(review: string, inputs: readonly string[]): Promise<void> {
  const folder = await realpath(dirname(review));
  for (const input of inputs) {
    const real = await realpath(input).catch(() => resolve(input));
    // A link in the folder of the review lets the session choose what is read.
    const parent = await realpath(dirname(input)).catch(() => resolve(dirname(input)));
    if (dirname(real) === folder || parent === folder) throw stop("REVIEW_FOLDER", `${input} is in the folder of the review, where the session can write`);
  }
}

async function changedLines(root: string, envelope: Envelope): Promise<Map<string, ChangedLines>> {
  const changed = new Map<string, ChangedLines>();
  for (const path of envelope.files_to_cover) changed.set(path, hunkLines(await changeDiff(root, envelope.merge_base, envelope.head, [path])));
  return changed;
}

/** All the files or none: no record is left without its report. */
async function writeNew(outputs: readonly (readonly [file: string | undefined, content: string])[]): Promise<void> {
  const made: string[] = [];
  for (const [file, content] of outputs) {
    if (file === undefined) continue;
    try {
      const handle = await open(file, "wx");
      made.push(file);
      try {
        await handle.writeFile(content);
      } finally {
        await handle.close();
      }
    } catch {
      for (const written of made) await rm(written, { force: true });
      throw stop("REVIEW_OUT", `cannot write ${file}, which must be a new file`);
    }
  }
}

interface Judged {
  readonly envelope: Envelope;
  readonly schemaText: string;
  readonly review: Review;
  readonly open: ReadonlyMap<string, OpenFinding>;
  readonly logs: readonly string[];
  readonly seen: Seen;
}

/** The file of the reviewer and the logs of its session; a file that cannot be used stops with exit code 2. */
async function judge(root: string, inputs: ReviewInputs, text: string, path: string, logPaths: readonly string[], earlier: Earlier): Promise<Judged> {
  const { envelope } = inputs;
  const schemaText = Buffer.from(inputs.files.get("findings.schema.json") ?? new Uint8Array()).toString("utf8");
  const schema: unknown = JSON.parse(schemaText);
  let review: Review;
  let open: ReadonlyMap<string, OpenFinding>;
  try {
    review = shaped(schema, "review", text, path) as Review;
    open = await examined(root, envelope, review, path, earlier);
  } catch (error) {
    throw error instanceof Stop ? new Stop(error.problems) : error;
  }
  const logs: string[] = [];
  for (const log of logPaths) logs.push(await inputText(log, "REVIEW_LOG"));
  const seen = displayed({ logs, files: review.files, changed: await changedLines(root, envelope) });
  if ("problems" in seen) throw new Stop(seen.problems);
  return { envelope, schemaText, review, open, logs, seen };
}

async function check(values: Values): Promise<Done> {
  const path = required(values, "review");
  const expected = required(values, "envelope");
  const text = await reviewerText(path);
  const logPaths = values.log ?? [];
  await outsideSession(path, [required(values, "description"), required(values, "facts"), ...logPaths]);
  const inputs = await built(values);
  if (envelopeSha(inputs) !== expected) throw stop("REVIEW_ENVELOPE", "the inputs changed: the envelope built now has another sha256");
  const { envelope, review, open, seen } = await judge(process.cwd(), inputs, text, path, logPaths, { previous: [], answers: null });
  const result: ReviewResult = decide({ envelope, review, open, seen, decisions: [], previous: [] });
  const record: ReviewRecord = { format: 1, envelope, review, open: [...open.values()], result, seen, ...BY_HAND };
  await writeNew([
    [values.record, `${JSON.stringify(record, null, 2)}\n`],
    [values.report, reviewReport(record, result)],
  ]);
  // A trial never exits with 0: no caller can take one for a GO.
  return { exit: EXIT.problems, text: `${[verdictLine(envelope, result), ...blockingLines(result)].join("\n")}\n`, keys: { result } };
}

/** What a record made by hand holds of the sessions. */
const BY_HAND = { made_by: "hand", sessions: [], replays: [], model: null } as const;

/** What a step gives, or a stop with its problems. */
function sound<T extends object>(result: T | { readonly problems: readonly Problem[] }, exit: number = EXIT.usage): T {
  if ("problems" in result) throw new Stop(result.problems, exit);
  return result;
}

const refuse = (problems: readonly Problem[]): void => {
  if (problems.length > 0) throw new Stop(problems, EXIT.problems);
};

function pullNumber(values: Values): number {
  const text = required(values, "pr");
  if (!/^[1-9]\d{0,8}$/.test(text)) throw stop("REVIEW_USAGE", "--pr must be the number of a pull request");
  return Number(text);
}

/** The commands that keep what a session gets and gives are not for a session. */
function outsideAgentRun(): void {
  const declared = declaredActor(process.env);
  if ("problem" in declared && declared.problem.code === "ACTOR_AGENT_RUN") throw new Stop([declared.problem], EXIT.problems);
}

const folderOf = async (pr: number): Promise<string> => sound(await pullFolder(process.env["FX_REVIEW_RECORDS"], pr)).folder;

const journalOf = async (folder: string): Promise<Journal> => sound<Journal>(await loadJournal(folder));

const writing = async (folder: string, write: (journal: Journal) => Promise<Done>): Promise<Done> =>
  sound<Done>(await locked(folder, async () => write(await journalOf(folder))));

const keptText = (journal: Journal, file: Kept): string => Buffer.from(journal.files.get(file.name) ?? new Uint8Array()).toString("utf8");

const attemptPrefix = ({ round, attempt }: { readonly round: number; readonly attempt: number }): string =>
  `round-${String(round)}-attempt-${String(attempt)}-`;

const earlierRecords = (journal: Journal): ReviewRecord[] => journal.entries.flatMap((entry) => (entry.kind === "record" ? [entry.content] : []));

const fetchEarlierHeads = (root: string, journal: Journal): Promise<void> =>
  fetchMissing(root, earlierRecords(journal).map((record) => record.envelope.head));

/** Writes the folder of the review, and the description beside it. */
async function writeFolder(out: string, inputs: ReviewInputs, before: () => Promise<void> = () => Promise.resolve()): Promise<void> {
  const description = join(dirname(out), "description.md");
  if (await isEntry(out)) throw stop("REVIEW_OUT", `${out} exists already`);
  if ((await isEntry(description)) && (await inputText(description, "REVIEW_OUT")) !== inputs.description) {
    throw stop("REVIEW_OUT", `${description} exists already with another text`);
  }
  // The folder is made first: `before` keeps nothing for a folder that cannot be made.
  await mkdir(out).catch(() => {
    throw stop("REVIEW_OUT", `cannot make the folder ${out}`);
  });
  await before();
  for (const [name, bytes] of inputs.files) await writeFile(join(out, name), bytes, { flag: "wx" });
  if (!(await isEntry(description))) await writeFile(description, inputs.description, { flag: "wx" });
}

async function prepared(values: Values): Promise<Done> {
  outsideAgentRun();
  const [pr, head, out] = [pullNumber(values), required(values, "head"), resolve(required(values, "out"))];
  const facts = await inputText(required(values, "facts"));
  const folder = await folderOf(pr);
  const root = process.cwd();
  const { pull } = sound(await readPullRequest(root, pr, head));
  return writing(folder, async (journal) => {
    const next = sound(nextReview(journal.entries, head), EXIT.problems);
    const answers = answersFor(journal.entries, head);
    await fetchEarlierHeads(root, journal);
    const inputs = sound<ReviewInputs>(
      await buildReview({
        root, pr, trial: false, main: MAIN, head, text: null, title: pull.title, description: pull.body, facts,
        round: next.round, attempt: next.attempt, previous: earlierRecords(journal), answers: answers === null ? null : { format: 1, answers },
        settings: null,
      }),
    );
    await writeFolder(out, inputs, async () => {
      const prefix = attemptPrefix(next);
      const kept: Kept[] = [];
      for (const [name, bytes] of [...inputs.files, ["description.md", Buffer.from(inputs.description)] as const]) {
        kept.push(await keep(folder, `${prefix}${name}`, bytes));
      }
      const envelope = kept.find((file) => file.name === `${prefix}envelope.json`);
      await appendLine(journal, "attempt", { ...next, head, envelope, inputs: kept.filter((file) => file !== envelope) });
    });
    const sha = envelopeSha(inputs);
    return { exit: EXIT.ok, text: `${sha}\n`, keys: { envelope_sha256: sha, ...next } };
  });
}

/** The inputs of the last attempt, built again from what was kept and from the commits of its envelope. */
async function rebuilt(root: string, journal: Journal, attempt: AttemptEntry): Promise<ReviewInputs> {
  const envelope = JSON.parse(keptText(journal, attempt.envelope)) as Envelope;
  const input = (name: string): string | undefined => {
    const file = attempt.inputs.find((item) => item.name === `${attemptPrefix(attempt)}${name}`);
    return file === undefined ? undefined : keptText(journal, file);
  };
  const answers = input("answers.json");
  const inputs = sound<ReviewInputs>(
    await buildReview({
      root, pr: envelope.pr, trial: false, main: envelope.main, head: envelope.head, text: null, title: envelope.title,
      description: input("description.md") ?? "", facts: input("facts.json") ?? "", round: attempt.round, attempt: attempt.attempt,
      previous: earlierRecords(journal), answers: answers === undefined ? null : (JSON.parse(answers) as Answers),
      settings: { model: envelope.model, effort: envelope.effort, mode: envelope.mode, limit_minutes: envelope.limit_minutes },
    }),
  );
  if (envelopeSha(inputs) !== attempt.envelope.sha256) throw stop("REVIEW_ENVELOPE", "the envelope built now is not the one of the attempt");
  return inputs;
}

async function recorded(values: Values): Promise<Done> {
  outsideAgentRun();
  const [pr, head, path] = [pullNumber(values), required(values, "head"), required(values, "review")];
  const folder = await folderOf(pr);
  const root = process.cwd();
  sound(await readPullRequest(root, pr, head));
  return writing(folder, async (journal) => {
    const { attempt } = sound(openAttempt(journal.entries, head));
    const text = await reviewerText(path);
    const logPaths = values.log ?? [];
    await outsideSession(path, logPaths);
    const inputs = await rebuilt(root, journal, attempt);
    const previous = earlierRecords(journal);
    const answers = inputs.files.get("answers.json");
    const judged = await judge(root, inputs, text, path, logPaths, {
      previous,
      answers: answers === undefined ? null : (JSON.parse(Buffer.from(answers).toString("utf8")) as Answers),
    });
    const { envelope, review, open, seen, schemaText } = judged;
    const asked = { format: 1, envelope, review, open: [...open.values()], seen, ...BY_HAND } as const;
    const counted = resultOfNew({ ...asked, result: decide({ envelope, review, open, seen, decisions: [], previous }) }, journal.entries);
    const record: ReviewRecord = { ...asked, result: counted };
    const prefix = attemptPrefix(attempt);
    const logs: Kept[] = [];
    for (const [index, log] of judged.logs.entries()) logs.push(await keep(folder, `${prefix}log-${String(index + 1)}.jsonl`, log));
    await appendLine(journal, "record", {
      round: attempt.round,
      attempt: attempt.attempt,
      head,
      record: await keep(folder, `${prefix}record.json`, `${JSON.stringify(record, null, 2)}\n`),
      report: await keep(folder, `${prefix}report.txt`, reviewReport(record, counted)),
      logs,
      schema: await keep(folder, `${prefix}schema.json`, schemaText),
    });
    return {
      exit: counted.verdict === "NO-GO" ? EXIT.problems : EXIT.ok,
      text: `${[verdictLine(envelope, counted), ...blockingLines(counted)].join("\n")}\n`,
      keys: { result: counted },
    };
  });
}

async function answered(values: Values): Promise<Done> {
  outsideAgentRun();
  const [pr, head, path] = [pullNumber(values), required(values, "head"), required(values, "file")];
  const folder = await folderOf(pr);
  const root = process.cwd();
  sound(await readPullRequest(root, pr, head));
  const text = await reviewerText(path);
  return writing(folder, async (journal) => {
    const last = lastRecord(journal.entries);
    const state = last === undefined ? undefined : stateNow(journal.entries, last.head);
    if (last === undefined || state === undefined || !("verdict" in state) || state.verdict !== "NO-GO") {
      throw new Stop([problem("REVIEW_ANSWER", "no answer is asked: there is no NO-GO", 1)], EXIT.problems);
    }
    const schema: unknown = JSON.parse((await blobText(root, MAIN, SCHEMA_PATH)) ?? "null");
    const checked = conform(schema, "answers", parsedJson(text, path));
    if ("problems" in checked) throw new Stop(checked.problems.map((item) => ({ ...item, path })));
    const answers = (checked.value as { readonly answers: readonly JournalAnswer[] }).answers;
    const open = new Map(last.content.open.map((item) => [item.finding.id, item]));
    const between = new Map<string, readonly string[]>();
    await fetchEarlierHeads(root, journal);
    for (const [id, { since }] of open) {
      const written = journal.entries.find((entry) => entry.kind === "record" && entry.round === since);
      if (written?.kind === "record") between.set(id, await commitsBetween(root, written.head, head));
    }
    refuse(answerProblems({ open, answers: { answers }, history: journal.entries, between }));
    await appendLine(journal, "answers", { head, answers });
    return { exit: EXIT.ok, text: "answers kept\n", keys: {} };
  });
}

async function decided(values: Values, ask: DecisionAsk): Promise<Done> {
  const folder = await folderOf(pullNumber(values));
  return writing(folder, async (journal) => {
    refuse(decisionProblems(journal.entries, ask));
    const { action, finding, file, head, actor, name, changed_by_me: changed, reason } = ask;
    await appendLine(journal, "decision", { action, finding, file, head, actor, name: name?.trim() ?? null, changed_by_me: changed, reason: reason.trim() });
    return { exit: EXIT.ok, text: "decision kept\n", keys: {} };
  });
}

async function accept(values: Values, actor: Actor): Promise<Done> {
  const changed = required(values, "changed-by-me");
  if (changed !== "yes" && changed !== "no") throw stop("REVIEW_USAGE", "--changed-by-me is yes or no");
  return decided(values, {
    action: "accept",
    head: required(values, "head"),
    finding: { id: required(values, "finding"), print: required(values, "print") },
    file: null,
    actor,
    name: null,
    changed_by_me: changed === "yes",
    reason: required(values, "reason"),
  });
}

async function letPass(values: Values, actor: Actor): Promise<Done> {
  const more = values["one-more-round"] === true;
  const subjects = [values.finding !== undefined, values.file !== undefined, more].filter(Boolean).length;
  if (subjects !== 1) throw stop("REVIEW_USAGE", "give one of --finding, --file and --one-more-round");
  return decided(values, {
    action: more ? "one-more-round" : "let-pass",
    head: required(values, "head"),
    finding: values.finding === undefined ? null : { id: values.finding, print: required(values, "print") },
    file: values.file ?? null,
    actor,
    name: required(values, "name"),
    changed_by_me: null,
    reason: required(values, "reason"),
  });
}

async function status(values: Values): Promise<Done> {
  const { entries } = await journalOf(await folderOf(pullNumber(values)));
  const last = lastRecord(entries);
  const state = stateNow(entries, values.head ?? last?.head ?? "");
  const rounds = entries.flatMap((entry) =>
    entry.kind === "record" ? [{ round: entry.round, attempt: entry.attempt, head: entry.head, verdict: entry.content.result.verdict }] : [],
  );
  const lines = rounds.map((item) => `round ${String(item.round)}, attempt ${String(item.attempt)}: ${item.verdict} on ${item.head}`);
  if ("none" in state || last === undefined) {
    const why = "none" in state ? state.none : "there is no record";
    return { exit: EXIT.usage, text: `${[...lines, `no verdict: ${why}`].join("\n")}\n`, keys: { rounds, none: why } };
  }
  const open = last.content.open.map(({ finding }) => ({ id: finding.id, severity: finding.severity, print: findingPrint(finding) }));
  lines.push(`VERDICT ${state.verdict} ${last.head}`, ...open.map((item) => harmless(`${item.id} ${item.severity} ${item.print}`)));
  return { exit: state.verdict === "NO-GO" ? EXIT.problems : EXIT.ok, text: `${lines.join("\n")}\n`, keys: { rounds, result: state, open } };
}

/** The actions on the kept records, with the options that each takes. */
const RECORD_ACTIONS: Readonly<Record<string, { readonly options: readonly string[]; readonly run: (values: Values, context: CommandContext) => Promise<Done> }>> = {
  prepare: { options: ["pr", "head", "facts", "out"], run: prepared },
  check: { options: ["pr", "head", "review", "log"], run: recorded },
  answer: { options: ["pr", "head", "file"], run: answered },
  accept: { options: ["pr", "head", "finding", "print", "changed-by-me", "reason"], run: (values, context) => asActor(values, context, accept) },
  decide: { options: ["pr", "head", "finding", "print", "file", "one-more-round", "name", "reason"], run: (values, context) => asActor(values, context, letPass) },
  status: { options: ["pr", "head"], run: status },
};

async function asActor(values: Values, context: CommandContext, action: (values: Values, actor: Actor) => Promise<Done>): Promise<Done> {
  const actor = commandActor(context);
  // `commandActor` has printed why there is none.
  return actor === undefined ? { exit: EXIT.problems, text: "", keys: {}, printed: true } : action(values, actor);
}

const TRIAL_ACTIONS: Readonly<Record<string, (values: Values) => Promise<Done>>> = { prepare, lint, check };

async function run(context: CommandContext): Promise<Done> {
  const [action = "", ...rest] = context.args;
  const trial = Object.hasOwn(TRIAL_ACTIONS, action) ? TRIAL_ACTIONS[action] : undefined;
  const kept = Object.hasOwn(RECORD_ACTIONS, action) ? RECORD_ACTIONS[action] : undefined;
  if (trial === undefined && kept === undefined) throw stop("REVIEW_USAGE", "the action is prepare, lint, check, answer, accept, decide or status");
  let values: Values;
  try {
    values = parseArgs({ args: rest, options: OPTIONS }).values;
  } catch (error) {
    throw stop("REVIEW_USAGE", error instanceof Error ? error.message : String(error));
  }
  if (trial !== undefined && (action === "lint" || values.trial === true)) return trial(values);
  if (kept === undefined) throw stop("REVIEW_USAGE", `${action} takes no --trial`);
  required(values, "pr");
  const extra = Object.keys(values).find((name) => !kept.options.includes(name));
  if (extra !== undefined) throw stop("REVIEW_USAGE", `${action} takes no --${extra} with --pr`);
  return kept.run(values, context);
}

function problemText(item: Problem): string {
  const place = item.path === undefined ? "" : `${item.path}:${String(item.line)} `;
  return harmless(`${place}${item.code} ${item.message}`);
}

function stopped(context: CommandContext, error: Stop): number {
  if (context.json) context.stdout(`${JSON.stringify({ ok: false, problems: error.problems })}\n`);
  else {
    const lines = `${error.problems.map(problemText).join("\n")}\n`;
    if (error.exit === EXIT.problems) context.stdout(lines);
    else context.stderr(error.problems.some((item) => item.code === "REVIEW_USAGE") ? `${lines}${USAGE}` : lines);
  }
  return error.exit;
}

/** `fx review` (REQ-068): the inputs of a review, the check of its file, its verdict and the records of a pull request. */
export const reviewCommand: Command = {
  name: "review",
  summary: "Review a change with a verdict computed by script: review prepare|lint|check|answer|accept|decide|status",
  async run(context) {
    try {
      const done = await run(context);
      if (done.printed === true) return done.exit;
      if (context.json) context.stdout(`${JSON.stringify({ ok: done.exit === EXIT.ok, problems: [], ...done.keys })}\n`);
      else context.stdout(done.text);
      return done.exit;
    } catch (error) {
      if (error instanceof Stop) return stopped(context, error);
      throw error;
    }
  },
};
