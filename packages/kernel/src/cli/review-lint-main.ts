// The lint of `fx review lint`. It runs alone in the box: it and what it imports use the modules of Node only.
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { examine, namedTexts, textLines, type ReadVersion } from "../check/review-examine.ts";
import { closeProblems, type Since } from "../check/review-proof.ts";
import { conform, type Answers, type Envelope, type OpenFinding, type Replay, type Review, type ReviewRecord } from "../check/review-shape.ts";
import { harmless } from "../check/review-verdict.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { EXIT } from "./registry.ts";

const REVIEW_LIMIT = 2 * 1024 * 1024;

/** A reason to stop a review command: its problems and the exit code. */
export class Stop extends Error {
  readonly problems: readonly Problem[];
  readonly exit: number;
  constructor(problems: readonly Problem[], exit: number = EXIT.usage) {
    super("review stopped");
    this.problems = problems;
    this.exit = exit;
  }
}

export const stop = (code: string, message: string): Stop => new Stop([problem(code, message, 1)]);

export function problemText(item: Problem): string {
  const place = item.path === undefined ? "" : `${item.path}:${String(item.line)} `;
  return harmless(`${place}${item.code} ${item.message}`);
}

export async function inputText(path: string, code = "REVIEW_INPUT", exit: number = EXIT.usage): Promise<string> {
  return readFile(path, "utf8").catch(() => {
    throw new Stop([problem(code, `cannot read ${path}`, 1)], exit);
  });
}

/** The file of the reviewer: a plain file, not a link, of at most 2 MiB. */
export async function reviewerText(path: string): Promise<string> {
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

export function parsedJson(text: string, path: string, exit: number = EXIT.usage): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Stop([{ ...problem("REVIEW_SHAPE", "the file is not JSON", 1), path }], exit);
  }
}

export function shaped(schema: unknown, name: string, text: string, path: string): unknown {
  const checked = conform(schema, name, parsedJson(text, path, EXIT.problems));
  if ("problems" in checked) throw new Stop(checked.problems.map((item) => ({ ...item, path })), EXIT.problems);
  return checked.value;
}

export interface Earlier {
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

/** What git prints; `undefined` when it fails, or cannot be started with these arguments: a path of the reviewer may hold a NUL. */
function gitText(root: string, args: readonly string[]): Promise<string | undefined> {
  const options = { cwd: root, env: { ...process.env, GIT_GRAFT_FILE: "/dev/null" }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 } as const;
  return new Promise((resolve) => {
    try {
      execFile("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args], options, (error, stdout) => {
        resolve(error === null ? stdout : undefined);
      });
    } catch {
      resolve(undefined);
    }
  });
}

/** The text of the file at `path` in `commit`; `undefined` when there is no file there. A submodule has no text. */
async function fileAt(root: string, commit: string, path: string): Promise<string | undefined> {
  const listed = await gitText(root, ["ls-tree", "-z", "--full-tree", commit, "--", path]);
  for (const entry of (listed ?? "").split("\0")) {
    const [, mode, oid, name] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(entry) ?? [];
    if (name !== path || oid === undefined || mode === "040000") continue;
    if (mode === "160000") return "";
    const blob = await gitText(root, ["cat-file", "blob", oid]);
    if (blob === undefined) throw new Error(`cannot read ${path} of ${commit}`);
    return blob;
  }
  return undefined;
}

/** The problems of `examine` and the findings still open, with the texts of both versions read from the repository. */
export async function examined(
  root: string,
  envelope: Envelope,
  review: Review,
  path: string,
  earlier: Earlier,
): Promise<ReadonlyMap<string, OpenFinding>> {
  const texts = new Map<string, readonly string[]>();
  for (const { version, file } of namedTexts(review)) {
    const text = await fileAt(root, version === "head" ? envelope.head : envelope.merge_base, file);
    if (text !== undefined) texts.set(`${version}\0${file}`, textLines(text));
  }
  const read: ReadVersion = (version, file) => texts.get(`${version}\0${file}`);
  const result = examine({ envelope, review, ...earlier, read });
  if (result.problems.length > 0) throw new Stop(result.problems.map((item) => ({ ...item, path })), EXIT.problems);
  return result.open;
}

/** `closeProblems` of the file, with the texts of `replays.json` and `since.json`; `after` are the proofs run after the session. */
export function closing(
  envelope: Envelope,
  review: Review,
  earlier: Earlier,
  files: { readonly replays: string; readonly since: string },
  after: readonly Replay[] = [],
): ReturnType<typeof closeProblems> & { readonly replays: readonly Replay[] } {
  const replays = [...(JSON.parse(files.replays) as readonly Replay[]), ...after];
  const since = new Map((JSON.parse(files.since) as readonly ({ readonly id: string } & Since)[]).map((item) => [item.id, item]));
  const open = earlier.previous.at(-1)?.open ?? [];
  return { ...closeProblems({ envelope, rechecks: review.rechecks ?? [], open, answers: earlier.answers, replays, since }), replays };
}

export interface LintInput {
  readonly repo: string;
  readonly input: string;
  readonly review: string;
}

async function linted({ repo, input, review: path }: LintInput): Promise<number> {
  const text = await reviewerText(path);
  let schema: unknown;
  let envelope: unknown;
  try {
    schema = JSON.parse(await inputText(join(input, "findings.schema.json")));
    envelope = JSON.parse(await inputText(join(input, "envelope.json")));
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw stop("REVIEW_INPUT", `a file of ${input} is not JSON`);
  }
  const checked = conform(schema, "envelope", envelope);
  if ("problems" in checked) throw new Stop(checked.problems);
  const review = shaped(schema, "review", text, path) as Review;
  const read = checked.value as Envelope;
  const earlier = await earlierRounds(input, schema, read);
  await examined(repo, read, review, path, earlier);
  if (read.since_sha256 !== null) {
    const files = { replays: await inputText(join(input, "replays.json")), since: await inputText(join(input, "since.json")) };
    const { problems } = closing(read, review, earlier, files);
    if (problems.length > 0) throw new Stop(problems.map((item) => ({ ...item, path })), EXIT.problems);
  }
  return review.files.filter((file) => file.read === "not_reviewed").length;
}

export async function lintReview(input: LintInput): Promise<{ readonly not_reviewed: number } | { readonly problems: readonly Problem[]; readonly exit: number }> {
  try {
    return { not_reviewed: await linted(input) };
  } catch (error) {
    if (error instanceof Stop) return { problems: error.problems, exit: error.exit };
    throw error;
  }
}

export const lintLine = (unread: number): string => `valid, ${String(unread)} files not reviewed\n`;

function options(args: string[]): Partial<LintInput> {
  const option = { type: "string" } as const;
  try {
    return parseArgs({ args, options: { repo: option, input: option, review: option } }).values;
  } catch {
    return {};
  }
}

async function main(args: string[]): Promise<number> {
  const { repo, input, review } = options(args);
  if (repo === undefined || input === undefined || review === undefined) {
    process.stderr.write("usage: fx review lint --repo <clone> --input <folder> --review <file>\n");
    return EXIT.usage;
  }
  const result = await lintReview({ repo, input, review });
  if (!("problems" in result)) {
    process.stdout.write(lintLine(result.not_reviewed));
    return EXIT.ok;
  }
  const stream = result.exit === EXIT.problems ? process.stdout : process.stderr;
  stream.write(`${result.problems.map(problemText).join("\n")}\n`);
  return result.exit;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
