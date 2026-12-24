import { createHash } from "node:crypto";
import { treeEntries } from "../check/box-kernel.ts";
import { parseRawDiff } from "../check/check-scope.ts";
import { laterRound } from "../check/review-examine.ts";
import { conform, type Envelope, type ReviewRecord } from "../check/review-shape.ts";
import { isStory, renderPrompt, reviewFiles, startReview, testTargets, type Versions } from "../check/review-subject.ts";
import { recordFaults } from "../check/review-verdict.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { objects, readScope } from "./check-scope.ts";

const FOLDER = "packages/kernel/playbooks/pull-request-review";
const TEXT_PATH = `${FOLDER}/review.md`;
const SCHEMA_PATH = `${FOLDER}/findings.schema.json`;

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
  readonly answers: unknown;
}

export interface ReviewInputs {
  readonly envelope: Envelope;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly description: string;
}

type Refused = { readonly problems: readonly Problem[] };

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

/** The diff of `paths`, the same bytes whatever the settings of the machine and the attributes of the change. */
export async function changeDiff(root: string, base: string, head: string, paths: readonly string[]): Promise<string> {
  if (paths.length === 0) return "";
  const result = await objects(
    [
      `--attr-source=${base}`, "-c", "core.quotePath=false", "-c", "diff.suppressBlankEmpty=false", "diff", "--no-renames", "--no-relative", "--no-color",
      "--no-ext-diff", "--no-textconv", "--full-index", "--unified=3", "--inter-hunk-context=0", "--diff-algorithm=myers",
      "--indent-heuristic", "--ignore-submodules=none", "--src-prefix=a/", "--dst-prefix=b/", base, head, "--", ...paths.map((path) => `:(top,literal)${path}`),
    ],
    root,
  );
  if (result.code !== 0) throw new Error(`cannot read the diff: ${result.stderr.trim()}`);
  return result.stdout;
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

/** The envelope of a review and the files of its folder, from git objects only. */
export async function buildReview(input: BuildInput): Promise<ReviewInputs | Refused> {
  const { root, description, facts } = input;
  const later = laterRound(input.round, input.previous, input.answers);
  if (later !== undefined) return { problems: [later] };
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

  const diff = await objects(["diff", "--raw", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", base, head, "--"], root);
  const changes = diff.code === 0 ? parseRawDiff(diff.stdout) : undefined;
  if (changes === undefined) return refused("REVIEW_GIT", "the changes cannot be read");
  const scoped = await readScope(root, base, head);
  if ("problems" in scoped) return scoped;
  const changed = reviewFiles(changes, scoped.scope.files);
  const covered = changed.filter((file) => file.kind !== "record").map((file) => file.path);

  const versions = async (path: string): Promise<Versions> => ({ base: await blobText(root, base, path), head: await blobText(root, head, path) });
  const stories = new Map<string, Versions>();
  for (const path of covered.filter(isStory)) stories.set(path, await versions(path));
  const broken: { path: string; why: string }[] = [];
  for (const { path } of changed.filter((file) => file.kind === "record")) {
    // One character for each byte: two bytes that are not UTF-8 must stay different.
    const [before, after] = [await blobText(root, base, path, "latin1"), await blobText(root, head, path, "latin1")];
    const why = recordFaults(before, after);
    if (why !== undefined) broken.push({ path, why });
  }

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
    targets: testTargets({ stories, files: changed }),
    records_broken: broken,
    text_sha256: sha256(text),
    schema_sha256: sha256(schemaText),
    review_kind: changed.some((file) => file.kind === "code") ? "code" : "documents",
    facts_sha256: sha256(facts),
    description_sha256: sha256(description),
    answers_sha256: null,
    previous: null,
  };
  const prompt = renderPrompt(text, envelope);
  if ("problems" in prompt) return prompt;
  const folder: Readonly<Record<string, string>> = {
    "envelope.json": json(envelope),
    "changed-files.json": json(changed),
    "change.diff": await changeDiff(root, base, head, covered),
    "facts.json": facts,
    "findings.schema.json": schemaText,
    "prompt.md": prompt.prompt,
    "start.json": json(startReview(covered)),
  };
  return { envelope, files: new Map(Object.entries(folder).map(([name, content]) => [name, Buffer.from(content)])), description };
}
