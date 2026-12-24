import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { examine, type ReadVersion } from "../../check/review-examine.ts";
import { conform, type Answers, type Envelope, type OpenFinding, type Review, type ReviewRecord, type ReviewResult } from "../../check/review-shape.ts";
import { hunkLines, namedTexts, textLines } from "../../check/review-subject.ts";
import { blockingLines, decide, displayed, harmless, reviewReport, verdictLine, type ChangedLines } from "../../check/review-verdict.ts";
import { blobText, buildReview, changeDiff, type BuildInput, type ReviewInputs } from "../../loop/review-inputs.ts";
import { isEntry } from "../../loop/util.ts";
import { problem } from "../../spec/common.ts";
import type { Problem } from "../../spec/read.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const REVIEW_LIMIT = 2 * 1024 * 1024;
const BUILD = "--main <commit> --head <commit> --title <text> --description <file> --facts <file> [--text <commit>]";
const USAGE = [
  `usage: fx review prepare --trial ${BUILD} --out <new folder>`,
  "       fx review lint --repo <clone> --input <folder> --review <file>",
  `       fx review check --trial ${BUILD} --envelope <sha256> --review <file> [--log <file>]... [--record <new file>] [--report <new file>]`,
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

function required(values: Values, name: "main" | "head" | "title" | "description" | "facts" | "out" | "repo" | "input" | "review" | "envelope"): string {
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

function shaped(schema: unknown, name: string, text: string, path: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Stop([{ ...problem("REVIEW_SHAPE", "the file is not JSON", 1), path }], EXIT.problems);
  }
  const checked = conform(schema, name, value);
  if ("problems" in checked) throw new Stop(checked.problems.map((item) => ({ ...item, path })), EXIT.problems);
  return checked.value;
}

interface Earlier {
  readonly previous: readonly ReviewRecord[];
  readonly answers: Answers | null;
}

/** The earlier records, oldest first, and the answers, as `prepare` wrote them in the folder. */
async function earlierRounds(folder: string, schema: unknown, envelope: Envelope): Promise<Earlier> {
  if (envelope.round === 1) return { previous: [], answers: null };
  const read = async (name: string, shape: string): Promise<unknown> => {
    const path = join(folder, name);
    return shaped(schema, shape, await inputText(path), path);
  };
  const rounds = (await readdir(folder))
    .flatMap((name) => /^previous-(\d+)\.json$/.exec(name)?.[1] ?? [])
    .sort((left, right) => Number(left) - Number(right));
  if (rounds.length === 0) throw stop("REVIEW_INPUT", `${folder} has no record of an earlier round`);
  const previous: ReviewRecord[] = [];
  for (const round of rounds) previous.push((await read(`previous-${round}.json`, "record")) as ReviewRecord);
  return { previous, answers: envelope.answers_sha256 === null ? null : ((await read("answers.json", "answers")) as Answers) };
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
}

async function prepare(values: Values): Promise<Done> {
  const out = resolve(required(values, "out"));
  const inputs = await built(values);
  const description = join(dirname(out), "description.md");
  if (await isEntry(out)) throw stop("REVIEW_OUT", `${out} exists already`);
  if ((await isEntry(description)) && (await inputText(description, "REVIEW_OUT")) !== inputs.description) {
    throw stop("REVIEW_OUT", `${description} exists already with another text`);
  }
  await mkdir(out);
  for (const [name, bytes] of inputs.files) await writeFile(join(out, name), bytes, { flag: "wx" });
  if (!(await isEntry(description))) await writeFile(description, inputs.description, { flag: "wx" });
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

async function check(values: Values): Promise<Done> {
  const path = required(values, "review");
  const expected = required(values, "envelope");
  const text = await reviewerText(path);
  const logPaths = values.log ?? [];
  await outsideSession(path, [required(values, "description"), required(values, "facts"), ...logPaths]);
  const inputs = await built(values);
  const { envelope } = inputs;
  if (envelopeSha(inputs) !== expected) throw stop("REVIEW_ENVELOPE", "the inputs changed: the envelope built now has another sha256");
  const schema: unknown = JSON.parse(Buffer.from(inputs.files.get("findings.schema.json") ?? new Uint8Array()).toString("utf8"));
  const root = process.cwd();
  let review: Review;
  let openFindings: ReadonlyMap<string, OpenFinding>;
  try {
    review = shaped(schema, "review", text, path) as Review;
    openFindings = await examined(root, envelope, review, path, { previous: [], answers: null });
  } catch (error) {
    throw error instanceof Stop ? new Stop(error.problems) : error;
  }
  const logs: string[] = [];
  for (const log of logPaths) logs.push(await inputText(log, "REVIEW_LOG"));
  const seen = displayed({ logs, files: review.files, changed: await changedLines(root, envelope) });
  if ("problems" in seen) throw new Stop(seen.problems);

  const result: ReviewResult = decide({ envelope, review, open: openFindings, seen, decisions: [], previous: [] });
  const record: ReviewRecord = { format: 1, envelope, review, open: [...openFindings.values()], result, seen, made_by: "hand" };
  await writeNew([
    [values.record, `${JSON.stringify(record, null, 2)}\n`],
    [values.report, reviewReport(record, result)],
  ]);
  // Only trials exist yet, and a trial never exits with 0: no caller can take one for a GO.
  return { exit: EXIT.problems, text: `${[verdictLine(envelope, result), ...blockingLines(result)].join("\n")}\n`, keys: { result } };
}

const ACTIONS: Readonly<Record<string, (values: Values) => Promise<Done>>> = { prepare, lint, check };

async function run(args: readonly string[]): Promise<Done> {
  const [action = "", ...rest] = args;
  const handler = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (handler === undefined) throw stop("REVIEW_USAGE", "the action is prepare, lint or check");
  let values: Values;
  try {
    values = parseArgs({ args: rest, options: OPTIONS }).values;
  } catch (error) {
    throw stop("REVIEW_USAGE", error instanceof Error ? error.message : String(error));
  }
  if (action !== "lint" && values.trial !== true) throw stop("REVIEW_RECORDS_NEEDED", "a review that is not a trial needs the kept records, which do not exist yet");
  return handler(values);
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

/** `fx review` (REQ-068/S-1): the inputs of a review, the check of its file, and its verdict. */
export const reviewCommand: Command = {
  name: "review",
  summary: "Review a change with a verdict computed by script (trials only): review prepare|lint|check",
  async run(context) {
    try {
      const done = await run(context.args);
      if (context.json) context.stdout(`${JSON.stringify({ ok: done.exit === EXIT.ok, problems: [], ...done.keys })}\n`);
      else context.stdout(done.text);
      return done.exit;
    } catch (error) {
      if (error instanceof Stop) return stopped(context, error);
      throw error;
    }
  },
};
