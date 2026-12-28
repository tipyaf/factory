import { createHash } from "node:crypto";
import { mkdir, open, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  answerProblems,
  decisionProblems,
  findingPrint,
  lastRecord,
  openAttempt,
  resultOfNew,
  stateNow,
  type DecisionAsk,
  type JournalAnswer,
} from "../../check/review-journal.ts";
import { comparisonText, namesMemory, tellsSomething, withFact } from "../../check/review-compare.ts";
import { maskSecrets } from "../../check/secrets.ts";
import { conform, type ReviewRecord, type ReviewResult } from "../../check/review-shape.ts";
import { blockingLines, decide, harmless, reviewReport, verdictLine } from "../../check/review-verdict.ts";
import { declaredActor } from "../../gate/override.ts";
import { blobText, buildReview, SCHEMA_PATH, type BuildInput, type ReviewInputs } from "../../loop/review-inputs.ts";
import { compareContinue, compareLabel, compareRun, compareShow } from "../../loop/review-compare.ts";
import { reviewGate } from "../../loop/review-gate.ts";
import { keepGo } from "../../loop/review-join.ts";
import { appendLine, pullFolder, withdrawnFact } from "../../loop/review-journal.ts";
import { commitsBetween, MAIN, readPullRequest } from "../../loop/review-pull.ts";
import {
  answersOf,
  earlierRecords,
  envelopeBytes,
  fetchEarlierHeads,
  journalOf,
  judge,
  nextInputs,
  rebuilt,
  runInput,
  runReview,
  sound,
  writeAttempt,
  writeRecord,
  writing,
} from "../../loop/review-run.ts";
import { boxPorts, type ReviewPorts } from "../../loop/review-box.ts";
import { isEntry } from "../../loop/util.ts";
import { problem } from "../../spec/common.ts";
import type { Problem } from "../../spec/read.ts";
import type { Actor } from "../../state/records.ts";
import { loadSecretRules } from "../../state/secret-rules.ts";
import { commandActor } from "../actor.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";
import { inputText, lintLine, lintReview, parsedJson, problemText, reviewerText, Stop, stop } from "../review-lint-main.ts";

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
  "       fx review run --pr <n> --head <sha>",
  "       fx review keep --pr <n> --head <sha>",
  "       fx review gate --pr <n> --head <full sha>",
  "       fx review compare run --version <commit>:<model>:<effort>:<mode> (two or more) --runs <n> --max-usd <amount> [--cases <id,id>]",
  "       fx review compare run --continue <id> --max-usd <amount>",
  "       fx review compare label <id> --file <labels.json> --by <name>",
  "       fx review compare show <id>",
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

type TextOption = { [Name in keyof Values]-?: NonNullable<Values[Name]> extends string ? Name : never }[keyof Values];

function required(values: Values, name: TextOption): string {
  const value = values[name];
  if (value === undefined) throw stop("REVIEW_USAGE", `--${name} is missing`);
  return value;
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

const envelopeSha = (inputs: ReviewInputs): string => createHash("sha256").update(envelopeBytes(inputs)).digest("hex");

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
  const result = await lintReview({ repo: required(values, "repo"), input: required(values, "input"), review: required(values, "review") });
  if ("problems" in result) throw new Stop(result.problems, result.exit);
  return { exit: EXIT.ok, text: lintLine(result.not_reviewed), keys: { not_reviewed: result.not_reviewed } };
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

async function check(values: Values): Promise<Done> {
  const path = required(values, "review");
  const expected = required(values, "envelope");
  const text = await reviewerText(path);
  const logPaths = values.log ?? [];
  await outsideSession(path, [required(values, "description"), required(values, "facts"), ...logPaths]);
  const inputs = await built(values);
  if (envelopeSha(inputs) !== expected) throw stop("REVIEW_ENVELOPE", "the inputs changed: the envelope built now has another sha256");
  const { envelope, review, open, seen } = await judge(process.cwd(), inputs, text, path, () => logTexts(logPaths), { previous: [], answers: null });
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

async function logTexts(paths: readonly string[]): Promise<string[]> {
  const logs: string[] = [];
  for (const log of paths) logs.push(await inputText(log, "REVIEW_LOG"));
  return logs;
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

/** The facts of the caller, with what was withdrawn before on the files of the change. */
async function withMemory(root: string, folder: string, inputs: ReviewInputs, facts: string): Promise<string> {
  const files = inputs.envelope.changed_files.map((file) => file.path);
  const past = await withdrawnFact(dirname(folder), files, new Date().toISOString());
  if (!tellsSomething(past.value)) return facts;
  const { rules } = sound(await loadSecretRules(root));
  return withFact(facts, { ...past, value: maskSecrets(past.value, rules).text });
}

async function prepared(values: Values): Promise<Done> {
  outsideAgentRun();
  const [pr, head, out] = [pullNumber(values), required(values, "head"), resolve(required(values, "out"))];
  const facts = await inputText(required(values, "facts"));
  const folder = await folderOf(pr);
  const root = process.cwd();
  const { pull } = sound(await readPullRequest(root, pr, head));
  if (namesMemory(facts)) throw stop("REVIEW_FACTS", "only `fx review` writes the fact `withdrawn-findings`");
  return writing(folder, async (journal) => {
    const asked = { pr, head, title: pull.title, description: pull.body, settings: null };
    const probe = await nextInputs(root, journal, { ...asked, facts });
    const remembered = await withMemory(root, folder, probe.inputs, facts);
    const { next, inputs } = remembered === facts ? probe : await nextInputs(root, journal, { ...asked, facts: remembered });
    await writeFolder(out, inputs, () => writeAttempt(journal, next, inputs));
    const sha = envelopeSha(inputs);
    return { exit: EXIT.ok, text: `${sha}\n`, keys: { envelope_sha256: sha, ...next } };
  });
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
    const judged = await judge(root, inputs, text, path, () => logTexts(logPaths), { previous, answers: answersOf(inputs) });
    const { envelope, review, open, withdrawn, seen } = judged;
    const asked = { format: 1, envelope, review, open: [...open.values()], seen, ...BY_HAND } as const;
    const counted = resultOfNew({ ...asked, result: decide({ envelope, review, open, seen, decisions: [], previous }) }, journal.entries);
    await writeRecord(journal, { ...asked, result: counted }, judged);
    return verdictDone(envelope, counted, withdrawn);
  });
}

function verdictDone(envelope: ReviewRecord["envelope"], result: ReviewResult, problems: readonly Problem[] = [], keys: Readonly<Record<string, unknown>> = {}): Done {
  return {
    exit: result.verdict === "NO-GO" ? EXIT.problems : EXIT.ok,
    text: `${[verdictLine(envelope, result), ...blockingLines(result), ...problems.map(problemText)].join("\n")}\n`,
    keys: { problems, result, ...keys },
  };
}

async function reviewed(values: Values, ports: ReviewPorts): Promise<Done> {
  outsideAgentRun();
  const [pr, head] = [pullNumber(values), required(values, "head")];
  const root = process.cwd();
  const { record, stopped, cost_usd, problems } = await runReview(root, await runInput(root, pr, head), ports);
  if (record !== null) return verdictDone(record.envelope, record.result, problems, { stopped, cost_usd });
  const lines = [...problems.map(problemText), `no verdict${stopped === null ? "" : `: ${harmless(stopped)}`}`];
  return { exit: EXIT.usage, text: `${lines.join("\n")}\n`, keys: { problems, result: null, stopped, cost_usd } };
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

async function kept(values: Values, ports: ReviewPorts, kernel: string): Promise<Done> {
  outsideAgentRun();
  const [pr, head] = [pullNumber(values), required(values, "head")];
  // Every refusal of `keep` is exit code 1, also one of a step that gives 2 elsewhere.
  const result = await keepGo(process.cwd(), { pr, head }, kernel, ports).catch((error: unknown) => {
    throw error instanceof Stop ? new Stop(error.problems, EXIT.problems) : error;
  });
  if ("problems" in result) throw new Stop(result.problems.map((item) => ({ ...item, message: harmless(item.message) })), EXIT.problems);
  return { exit: EXIT.ok, text: `kept GO ${head} from ${result.from}\n`, keys: { head, from: result.from, joined: result.joined } };
}

async function gated(values: Values): Promise<Done> {
  const [pr, head] = [pullNumber(values), required(values, "head")];
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) throw stop("REVIEW_USAGE", "--head is the full sha of a commit");
  const found = await reviewGate(process.cwd(), { pr, head });
  const [answer, why] = [found.answer, harmless(found.why)];
  return { exit: answer === "pass" ? EXIT.ok : EXIT.problems, text: `REVIEW GATE ${answer} ${why}\n`, keys: { answer, why } };
}

/** The actions on the kept records, with the options that each takes. */
const RECORD_ACTIONS: Readonly<Record<string, { readonly options: readonly string[]; readonly run: (values: Values, context: CommandContext, ports: ReviewPorts, kernel: string) => Promise<Done> }>> = {
  prepare: { options: ["pr", "head", "facts", "out"], run: prepared },
  check: { options: ["pr", "head", "review", "log"], run: recorded },
  answer: { options: ["pr", "head", "file"], run: answered },
  accept: { options: ["pr", "head", "finding", "print", "changed-by-me", "reason"], run: (values, context) => asActor(values, context, accept) },
  decide: { options: ["pr", "head", "finding", "print", "file", "one-more-round", "name", "reason"], run: (values, context) => asActor(values, context, letPass) },
  status: { options: ["pr", "head"], run: status },
  run: { options: ["pr", "head"], run: (values, _context, ports) => reviewed(values, ports) },
  keep: { options: ["pr", "head"], run: (values, _context, ports, kernel) => kept(values, ports, kernel) },
  gate: { options: ["pr", "head"], run: gated },
};

async function asActor(values: Values, context: CommandContext, action: (values: Values, actor: Actor) => Promise<Done>): Promise<Done> {
  const actor = commandActor(context);
  // `commandActor` has printed why there is none.
  return actor === undefined ? { exit: EXIT.problems, text: "", keys: {}, printed: true } : action(values, actor);
}

const COMPARE_OPTIONS = {
  version: { type: "string", multiple: true },
  runs: { type: "string" },
  "max-usd": { type: "string" },
  cases: { type: "string" },
  continue: { type: "string" },
  file: { type: "string" },
  by: { type: "string" },
} as const;

type CompareValues = ReturnType<typeof parseArgs<{ options: typeof COMPARE_OPTIONS }>>["values"];

function amount(values: CompareValues): number {
  const value = Number(values["max-usd"]);
  if (!Number.isFinite(value) || value <= 0) throw stop("REVIEW_USAGE", "--max-usd is an amount above 0");
  return value;
}

/** Refuses an option that this form does not take. */
function only(values: CompareValues, options: readonly string[]): void {
  const extra = Object.keys(values).find((name) => !options.includes(name));
  if (extra !== undefined) throw stop("REVIEW_USAGE", `this form of compare takes no --${extra}`);
}

async function comparing(values: CompareValues, ports: ReviewPorts): Promise<string> {
  outsideAgentRun();
  if (values.continue !== undefined) {
    only(values, ["continue", "max-usd"]);
    return compareContinue(process.cwd(), values.continue, amount(values), ports);
  }
  only(values, ["version", "runs", "max-usd", "cases"]);
  const { version: versions = [], runs = "" } = values;
  if (versions.length < 2 || new Set(versions).size !== versions.length) throw stop("REVIEW_USAGE", "give two different versions or more");
  if (!/^[1-9]\d{0,2}$/.test(runs)) throw stop("REVIEW_USAGE", "--runs is a number of runs");
  return compareRun(process.cwd(), { versions, runs: Number(runs), maxUsd: amount(values), cases: values.cases?.split(",") }, ports);
}

async function compare(args: readonly string[], ports: ReviewPorts): Promise<Done> {
  const [form = "", ...rest] = args;
  let parsed: { readonly values: CompareValues; readonly positionals: readonly string[] };
  try {
    parsed = parseArgs({ args: rest, options: COMPARE_OPTIONS, allowPositionals: true });
  } catch (error) {
    throw stop("REVIEW_USAGE", error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  const [id, ...more] = positionals;
  if (form === "run" && id === undefined) {
    const made = await comparing(values, ports);
    return { exit: EXIT.ok, text: `comparison ${made}: every trial is done\n`, keys: { id: made } };
  }
  if ((form !== "label" && form !== "show") || id === undefined || more.length > 0) throw stop("REVIEW_USAGE", "compare is run, label <id> or show <id>");
  if (form === "show") {
    only(values, []);
    const { comparison, versions } = await compareShow(process.cwd(), id);
    return { exit: EXIT.ok, text: comparisonText(comparison, versions), keys: { comparison, versions } };
  }
  outsideAgentRun();
  only(values, ["file", "by"]);
  const { file, by = "" } = values;
  if (file === undefined || by.trim() === "") throw stop("REVIEW_USAGE", "label takes --file and --by");
  await compareLabel(process.cwd(), id, await inputText(file, "COMPARE_LABELS", EXIT.problems), by.trim());
  return { exit: EXIT.ok, text: "labels kept\n", keys: {} };
}

const TRIAL_ACTIONS: Readonly<Record<string, (values: Values) => Promise<Done>>> = { prepare, lint, check };

async function run(context: CommandContext, ports: ReviewPorts, kernel: string): Promise<Done> {
  const [action = "", ...rest] = context.args;
  if (action === "compare") return compare(rest, ports);
  const trial = Object.hasOwn(TRIAL_ACTIONS, action) ? TRIAL_ACTIONS[action] : undefined;
  const onRecords = Object.hasOwn(RECORD_ACTIONS, action) ? RECORD_ACTIONS[action] : undefined;
  if (trial === undefined && onRecords === undefined) throw stop("REVIEW_USAGE", "the action is prepare, lint, check, answer, accept, decide, status, run, keep, gate or compare");
  let values: Values;
  try {
    values = parseArgs({ args: rest, options: OPTIONS }).values;
  } catch (error) {
    throw stop("REVIEW_USAGE", error instanceof Error ? error.message : String(error));
  }
  if (trial !== undefined && (action === "lint" || values.trial === true)) return trial(values);
  if (onRecords === undefined) throw stop("REVIEW_USAGE", `${action} takes no --trial`);
  required(values, "pr");
  const extra = Object.keys(values).find((name) => !onRecords.options.includes(name));
  if (extra !== undefined) throw stop("REVIEW_USAGE", `${action} takes no --${extra} with --pr`);
  return onRecords.run(values, context, ports, kernel);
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

/** The folder of the kernel that runs. */
const OWN_KERNEL = fileURLToPath(new URL("../../..", import.meta.url));

/** `fx review` (REQ-068, REQ-069, REQ-070): the inputs, the check, the verdict, the run, the records and the comparisons of reviews. */
export function createReviewCommand(ports: ReviewPorts, kernel: string = OWN_KERNEL): Command {
  return {
    name: "review",
    summary: "Review a change with a verdict computed by script: review prepare|lint|check|answer|accept|decide|status|run|keep|gate|compare",
    async run(context) {
      try {
        const done = await run(context, ports, kernel);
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
}

export const reviewCommand: Command = createReviewCommand(boxPorts);
