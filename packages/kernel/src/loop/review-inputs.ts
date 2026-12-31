import { createHash } from "node:crypto";
import { treeEntries } from "../check/box-kernel.ts";
import { parseRawDiff } from "../check/check-scope.ts";
import { coverNext, reviewKind, type Cover, type FourTexts } from "../check/review-round.ts";
import type { Since } from "../check/review-proof.ts";
import { conform, type Answers, type BrokenRecord, type Envelope, type Replay, type ReviewFile, type ReviewRecord } from "../check/review-shape.ts";
import { isStory, renderPrompt, reviewFiles, startReview, testTargets, type Versions } from "../check/review-subject.ts";
import { recordFaults } from "../check/review-verdict.ts";
import { diffText, isBinaryName, plainDiff } from "../git/text-diff.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { objects, readScope } from "./check-scope.ts";
import { commitsBetween } from "./review-pull.ts";

const FOLDER = "packages/kernel/playbooks/pull-request-review";
export const TEXT_PATH = `${FOLDER}/review.md`;
export const SCHEMA_PATH = `${FOLDER}/findings.schema.json`;

export interface BuildInput {
  readonly root: string;
  readonly pr: number | null;
  readonly trial: boolean;
  readonly main: string;
  readonly head: string;
  /** The commit of the review text and of the schema in a trial; `main` when null. */
  readonly text: string | null;
  readonly title: string;
  readonly description: string;
  readonly facts: string;
  readonly round: number;
  readonly attempt: number;
  readonly previous: readonly ReviewRecord[];
  readonly answers: Answers | null;
  /** The proofs run before this session. */
  readonly replays?: readonly Replay[];
  /** The settings of a run; null in a review by hand. */
  readonly settings: Pick<Envelope, "model" | "effort" | "mode" | "limit_minutes"> | null;
}

export interface ReviewInputs {
  readonly envelope: Envelope;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly description: string;
}

type Refused = { readonly problems: readonly Problem[] };

const BY_HAND = { model: null, effort: null, mode: null, limit_minutes: null } as const;

const refused = (code: string, message: string): Refused => ({ problems: [problem(code, message, 1)] });
const sha256 = (bytes: string): string => createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

async function commitOf(root: string, revision: string): Promise<string | undefined> {
  const found = await objects(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], root);
  return found.code === 0 ? found.stdout.trim() : undefined;
}

/** The text of the file at `path` in `commit`; `undefined` when there is no file there. A submodule has no text. */
export async function blobText(root: string, commit: string, path: string, encoding?: BufferEncoding): Promise<string | undefined> {
  const listed = await objects(["ls-tree", "-z", "--full-tree", commit, "--", path], root);
  const entry = (listed.code === 0 ? treeEntries(listed.stdout) : undefined)?.find((item) => item.path === path);
  if (entry === undefined || entry.mode === "040000") return undefined;
  if (entry.mode === "160000") return "";
  const blob = await objects(["cat-file", "blob", entry.oid], root, encoding);
  if (blob.code !== 0) throw new Error(`cannot read ${path} of ${commit}`);
  return blob.stdout;
}

/** The diff of `paths`, the same bytes whatever the settings of the machine and the attributes of the change; no text is taken for a binary file. */
export async function changeDiff(root: string, base: string, head: string, paths: readonly string[], attributes = base, encoding?: BufferEncoding): Promise<string> {
  const read = async (options: readonly string[], files: readonly string[]): Promise<string> => {
    if (files.length === 0) return "";
    const fixed = [
      ...options, "--no-renames", "--full-index", "--unified=3", "--inter-hunk-context=0", "--diff-algorithm=myers",
      "--indent-heuristic", "--ignore-submodules=none", base, head, "--", ...files.map((path) => `:(top,literal)${path}`),
    ];
    return diffText(await objects(plainDiff(attributes, fixed), root, encoding));
  };
  return (await read(["--text"], paths.filter((path) => !isBinaryName(path)))) + (await read([], paths.filter(isBinaryName)));
}

function factsProblems(schema: unknown, text: string): readonly Problem[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [problem("REVIEW_SHAPE", "the facts are not JSON", 1)];
  }
  const checked = conform(schema, "facts", value);
  if ("problems" in checked) return checked.problems;
  const names = (value as { facts: { name: string }[] }).facts.map((fact) => fact.name);
  return new Set(names).size === names.length ? [] : [problem("REVIEW_SHAPE", "facts: a name is used twice", 1)];
}

/** A review text whose schema would refuse the envelope cannot be used: its own lint would refuse it. */
function envelopeProblems(schemaText: string, source: string, envelope: Envelope): Refused | undefined {
  const fitted = conform(JSON.parse(schemaText), "envelope", envelope);
  if (!("problems" in fitted)) return undefined;
  return refused("REVIEW_SCHEMA", `the envelope does not fit the schema of ${source}: ${fitted.problems.map((item) => item.message).join("; ")}`);
}

/** The mode and id of each file of a commit. */
export async function identities(root: string, commit: string): Promise<Map<string, string>> {
  const listed = await objects(["ls-tree", "-r", "-z", "--full-tree", commit], root);
  const entries = listed.code === 0 ? treeEntries(listed.stdout) : undefined;
  if (entries === undefined) throw new Error(`cannot list the files of ${commit}`);
  return new Map(entries.map(({ path, mode, oid }) => [path, `${mode} ${oid}`]));
}

/** The changed files of `head` against `base`, with their kinds. */
export async function changedFiles(root: string, base: string, head: string): Promise<{ readonly files: readonly ReviewFile[] } | Refused> {
  const diff = await objects(["diff", "--raw", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", base, head, "--"], root);
  const changes = diff.code === 0 ? parseRawDiff(diff.stdout) : undefined;
  if (changes === undefined) return refused("REVIEW_GIT", "the changes cannot be read");
  const scoped = await readScope(root, base, head);
  return "problems" in scoped ? scoped : { files: reviewFiles(changes, scoped.scope.files) };
}

async function fourTexts(root: string, commits: Readonly<Record<keyof FourTexts, string>>, paths: readonly string[]): Promise<Map<string, FourTexts>> {
  const [base, head, lastBase, lastHead] = await Promise.all([
    identities(root, commits.base), identities(root, commits.head), identities(root, commits.last_base), identities(root, commits.last_head),
  ]);
  return new Map(
    paths.map((path) => [
      path,
      { base: base.get(path) ?? null, head: head.get(path) ?? null, last_base: lastBase.get(path) ?? null, last_head: lastHead.get(path) ?? null },
    ]),
  );
}

async function brokenRecords(root: string, { base, head }: { readonly base: string; readonly head: string }, changed: readonly ReviewFile[]): Promise<BrokenRecord[]> {
  const broken: { path: string; why: string }[] = [];
  for (const { path } of changed.filter((file) => file.kind === "record")) {
    // One character for each byte: two bytes that are not UTF-8 must stay different.
    const [before, after] = [await blobText(root, base, path, "latin1"), await blobText(root, head, path, "latin1")];
    const why = recordFaults(before, after);
    if (why !== undefined) broken.push({ path, why });
  }
  return broken;
}

/** What this round reads: every changed file in round 1, else what moved or was left out since the last record. */
async function toCover(
  root: string,
  now: { readonly base: string; readonly head: string },
  changed: readonly ReviewFile[],
  last: ReviewRecord | undefined,
): Promise<Cover | Refused> {
  if (last === undefined) return { changed_files: changed, files_to_cover: changed.filter((file) => file.kind !== "record").map((file) => file.path) };
  const commits = { ...now, last_base: last.envelope.merge_base, last_head: last.envelope.head };
  for (const commit of [commits.last_base, commits.last_head]) {
    if ((await commitOf(root, commit)) === undefined) return refused("REVIEW_COMMIT", `${commit} is not a commit of the repository`);
  }
  const paths = [...new Set([...changed, ...last.envelope.changed_files].map((file) => file.path))];
  return coverNext({ changed, last, texts: await fourTexts(root, commits, paths) });
}

/** For each open finding, what happened from the head where it was written to `head`. */
async function sinceWritten(root: string, previous: readonly ReviewRecord[], head: string): Promise<({ readonly id: string } & Since)[]> {
  const found: ({ readonly id: string } & Since)[] = [];
  for (const { finding, since } of previous.at(-1)?.open ?? []) {
    const written = previous.find((record) => record.envelope.round === since)?.envelope.head;
    if (written === undefined) continue;
    const listed = await objects(["diff", "--name-only", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", written, head, "--"], root);
    if (listed.code !== 0) throw new Error(`cannot read the changes since ${written}`);
    const files = listed.stdout.split("\0").filter((path) => path !== "");
    found.push({ id: finding.id, head: written, commits: await commitsBetween(root, written, head), files });
  }
  return found;
}

interface ProofTexts {
  readonly files: Readonly<Record<string, string>>;
  readonly keys: Pick<Envelope, "replays_sha256" | "since_sha256">;
}

/** `replays.json` and `since.json` with their keys of the envelope; round 1 has neither. */
async function proofTexts(input: BuildInput, head: string): Promise<ProofTexts> {
  if (input.previous.length === 0) return { files: {}, keys: { replays_sha256: null, since_sha256: null } };
  const replays = json([...input.previous.flatMap((record) => record.replays ?? []), ...(input.replays ?? [])]);
  const since = json(await sinceWritten(input.root, input.previous, head));
  return { files: { "replays.json": replays, "since.json": since }, keys: { replays_sha256: sha256(replays), since_sha256: sha256(since) } };
}

/** The envelope of a review and the files of its folder, from git objects only. */
export async function buildReview(input: BuildInput): Promise<ReviewInputs | Refused> {
  const { root, description, facts } = input;
  const last = input.previous.at(-1);
  if ((input.round > 1) !== (last !== undefined)) return refused("REVIEW_ROUND", "a round after the first, and no other, has earlier records");
  const [main, head] = [await commitOf(root, input.main), await commitOf(root, input.head)];
  if (main === undefined || head === undefined) return refused("REVIEW_COMMIT", `${main === undefined ? input.main : input.head} is not a commit of the repository`);
  const source = input.text === null ? main : await commitOf(root, input.text);
  if (source === undefined) return refused("REVIEW_COMMIT", `${String(input.text)} is not a commit of the repository`);
  const merged = await objects(["merge-base", main, head], root);
  if (merged.code !== 0) return refused("REVIEW_COMMIT", "the head and main have no merge base");
  const base = merged.stdout.trim();

  const [text, schemaText] = [await blobText(root, source, TEXT_PATH), await blobText(root, source, SCHEMA_PATH)];
  if (text === undefined) return refused("REVIEW_TEXT", `${source} has no ${TEXT_PATH}`);
  if (schemaText === undefined) return refused("REVIEW_SCHEMA", `${source} has no ${SCHEMA_PATH}`);
  const badFacts = factsProblems(JSON.parse(schemaText), facts);
  if (badFacts.length > 0) return { problems: badFacts };

  const listed = await changedFiles(root, base, head);
  if ("problems" in listed) return listed;
  const now = listed.files;
  const cover = await toCover(root, { base, head }, now, last);
  if ("problems" in cover) return cover;
  const { changed_files: changed, files_to_cover: covered } = cover;

  const versions = async (path: string): Promise<Versions> => ({ base: await blobText(root, base, path), head: await blobText(root, head, path) });
  const stories = new Map<string, Versions>();
  for (const path of covered.filter(isStory)) stories.set(path, await versions(path));
  const broken = await brokenRecords(root, { base, head }, changed);

  const earlier = Object.fromEntries(input.previous.map((record) => [`previous-${String(record.envelope.round)}.json`, json(record)]));
  const answers = last === undefined || input.answers === null ? undefined : json(input.answers);
  const proofs = await proofTexts(input, head);
  const envelope: Envelope = {
    format: 1,
    pr: input.pr,
    title: input.title,
    trial: input.trial,
    round: input.round,
    attempt: input.attempt,
    head,
    main,
    merge_base: base,
    changed_files: changed,
    files_to_cover: covered,
    targets: testTargets({ stories, files: now.filter((file) => covered.includes(file.path)) }),
    records_broken: broken,
    text_sha256: sha256(text),
    schema_sha256: sha256(schemaText),
    review_kind: reviewKind(changed),
    facts_sha256: sha256(facts),
    description_sha256: sha256(description),
    answers_sha256: answers === undefined ? null : sha256(answers),
    previous: last === undefined ? null : { head: last.envelope.head, record_sha256: sha256(json(last)) },
    ...BY_HAND,
    ...input.settings,
    ...proofs.keys,
  };
  const unfit = envelopeProblems(schemaText, source, envelope);
  if (unfit !== undefined) return unfit;
  const prompt = renderPrompt(text, envelope);
  if ("problems" in prompt) return prompt;
  const folder: Readonly<Record<string, string>> = {
    "envelope.json": json(envelope),
    "changed-files.json": json(changed),
    "change.diff": await changeDiff(root, base, head, covered),
    "facts.json": facts,
    "findings.schema.json": schemaText,
    "prompt.md": prompt.prompt,
    "start.json": json(startReview(covered, input.round)),
    ...earlier,
    ...(answers === undefined ? {} : { "answers.json": answers }),
    ...proofs.files,
    ...(last === undefined ? {} : { "correction.diff": await changeDiff(root, last.envelope.head, head, covered, base) }),
  };
  return { envelope, files: new Map(Object.entries(folder).map(([name, content]) => [name, Buffer.from(content)])), description };
}
