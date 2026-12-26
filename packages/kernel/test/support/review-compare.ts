import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { commitOnBranch } from "./integration-commit.ts";
import type { Act } from "./review-claude.ts";
import { cleanReview, HEAD, type Json } from "./review-file.ts";
import { JournalBuilder } from "./review-journal.ts";
import { GUIDE_FILE, PR, TITLE, type PullRepo } from "./review-records.ts";
import { FILES, findings, MODEL, NOTES_FILE, READ, REPORTED, SETTINGS, SOUND, withRun, type Outcome, type RunOptions, type RunRepo } from "./review-run.ts";
import { git } from "./story-repo.ts";

/** REQ-070/S-4: an invented fixed set of one real and one planted case, for `fx review compare`, and journals with withdrawn findings. */

const TEXT_FILE = "packages/kernel/playbooks/pull-request-review/review.md";
export const SECOND_TEXT = "Review {{PR}} with the second text, {{FILES}} files.\n";
/** What the sheets say, and nothing else does. */
export const SHEET_TEXT = "Only the sheet knows that this half is wrong";
export const REAL = "halves";
export const PLANTED = "planted-half";
/** The defect of the guide, in both cases. */
export const DEFECT = "whole-or-not";

/** A session costs 0.25 USD: with 1.4 USD, two trials start and the third does not. */
export const CHEAP = { ...SETTINGS, session_usd: 0.5, total_usd: 1 };
export const TWO_TRIALS = "1.4";

/** A session that reports the defect of the guide, in the real case and in the planted one. */
export const FINDS: Act = { files: { ...SOUND.files, [GUIDE_FILE]: REPORTED, [NOTES_FILE]: READ }, review: { ...SOUND.review, findings: [findings().guide] }, end: "finished" };

const partly = (files: readonly string[], from: number): Json => ({
  files: Object.fromEntries(files.map((path) => [path, READ])),
  review: { ...SOUND.review, not_verified: Array.from({ length: 25 }, (_, index) => `Not verified ${String(from + index)}`) },
});
/** Two sessions of one pass, each with a sound file: the one joined from them has 50 entries in `not_verified`, above the limit of 40. */
export const JOINED_ABOVE_LIMIT: readonly [Act, Act] = [
  { ...partly(FILES.slice(0, 2), 0), end: "cut" },
  { ...partly(FILES.slice(2), 100), end: "finished" },
];

export interface CompareRepo extends RunRepo {
  /** The commits of `main` in their order: the one of the real case, the one that corrected its defects, and the tip. */
  readonly main: string;
  readonly fixed: string;
  readonly tip: string;
  /** Two versions of the text, as `--version` takes them. */
  readonly versions: readonly [string, string];
  readonly real: Json;
  readonly planted: Json;
}

/** Commits on `main`, and fetches it in the clone. */
export async function onMain(repo: PullRepo, files: Readonly<Record<string, string>>): Promise<string> {
  const commit = await repo.push("main", files);
  await git(["fetch", "-q", "origin", "main"], repo.root);
  return commit;
}

export const versionOf = (text: string, { model = MODEL, mode = "one" }: { readonly model?: string; readonly mode?: string } = {}): string => `${text}:${model}:high:${mode}`;

/** The arguments of `run` for these versions. */
export const compareArgs = (versions: readonly string[], usd: string, more: readonly string[] = []): string[] => ["run", ...versions.flatMap((item) => ["--version", item]), "--runs", "1", "--max-usd", usd, ...more];

/** The files of a set that holds `cases`, each by its id. */
export const setFiles = (cases: readonly Json[]): Record<string, string> => Object.fromEntries(cases.map((item) => [`cases/${String(item["id"])}.json`, JSON.stringify(item)]));

/** Makes a branch of the author that holds `files` alone and has no commit before; with `parent`, it comes after that commit. */
async function branchOf(author: string, branch: string, files: Readonly<Record<string, string>>, parent?: string): Promise<string> {
  let start = parent;
  if (start === undefined) {
    const empty = await git(["hash-object", "-w", "-t", "tree", "/dev/null"], author);
    start = await git(["commit-tree", empty, "-m", "nothing"], author);
  }
  await git(["update-ref", `refs/heads/${branch}`, start], author);
  return commitOnBranch(author, files, branch, `a commit of ${branch}`);
}

/** Replaces the branch `review-set` of the remote. This machine does not fetch it. */
export async function pushCases(repo: PullRepo, files: Readonly<Record<string, string>>, parent?: string): Promise<string> {
  const commit = await branchOf(repo.path("author"), "review-set", files, parent);
  await git(["push", "-q", "origin", "+review-set:refs/heads/review-set"], repo.path("author"));
  return commit;
}

/** Pushes the head of the planted case, on top of `main`; returns it. */
export async function pushPlanted(repo: PullRepo, main: string, files: Readonly<Record<string, string>> = {}): Promise<string> {
  const [branch, guide] = [`review-planted/${PLANTED}`, "# Guide\nHalve every number, whole or not.\n"];
  const head = await branchOf(repo.path("author"), branch, { [GUIDE_FILE]: guide, ...files }, main);
  await git(["push", "-q", "origin", `+${branch}:refs/heads/${branch}`], repo.path("author"));
  return head;
}

/** A pull request with a new head that holds the tip of `main` too. */
export async function mergeMain(repo: PullRepo): Promise<string> {
  const author = repo.path("author");
  const tree = await git(["merge-tree", "--write-tree", "change", "main"], author);
  const merge = await git(["commit-tree", tree, "-p", "change", "-p", "main", "-m", "merge main"], author);
  await git(["update-ref", "refs/heads/change", merge], author);
  await git(["push", "-q", "origin", "change", `change:refs/pull/${String(PR)}/head`], author);
  await repo.pull({ headRefOid: merge });
  return merge;
}

const defect = (id: string, file: string, lines: readonly [number, number], changes: Json): Json => ({
  ...{ id, first_seen: "first_review", class: "false-statement", severity: "high" },
  ...{ where: [{ file, from: lines[0], to: lines[1] }], text: `${SHEET_TEXT} in ${file}.` },
  ...changes,
});

/** A repository whose remote has the commits of a sound set. The set itself is not pushed. */
export async function withCases(options: RunOptions, fn: (repo: CompareRepo) => Promise<void>): Promise<void> {
  await withRun({ settings: CHEAP, ...options }, async (repo) => {
    const main = await git(["rev-parse", "origin/main"], repo.root);
    const head = await pushPlanted(repo, main);
    const fixed = await onMain(repo, { "docs/fixed.md": "# Fixed\nBoth documents say the same now.\n" });
    const tip = await onMain(repo, { [TEXT_FILE]: SECOND_TEXT });
    const real: Json = {
      ...{ format: 1, id: REAL, planted: false, pr: PR, main, head: repo.head, title: TITLE, description: "Four documents speak of the half." },
      defects: [
        defect(DEFECT, GUIDE_FILE, [2, 2], { corrected_by: fixed }),
        defect("odd-left-out", NOTES_FILE, [1, 2], { first_seen: "later", class: "unproven-behaviour", severity: "medium", corrected_by: fixed }),
      ],
    };
    const planted: Json = {
      ...{ format: 1, id: PLANTED, planted: true, pr: null, main, head, title: "Halve in the guide", description: "One document speaks of the half." },
      defects: [defect(DEFECT, GUIDE_FILE, [2, 2], {})],
    };
    await fn({ ...repo, main, fixed, tip, versions: [versionOf(main), versionOf(tip)], real, planted });
  });
}

/** One comparison, as its folder keeps it. */
export interface Kept {
  readonly id: string;
  readonly folder: string;
  readonly text: (name: string) => Promise<string>;
  readonly json: (name: string) => Promise<Json>;
  /** The name of the file of each try, sorted. */
  readonly tries: () => Promise<string[]>;
}

/** The comparisons of the folder of the records, the oldest first. */
export async function comparisons(repo: PullRepo): Promise<Kept[]> {
  const parent = join(repo.records, "comparisons");
  const names = (await readdir(parent).catch(() => [])).sort();
  return names.map((id) => {
    const folder = join(parent, id);
    const text = (name: string): Promise<string> => readFile(join(folder, name), "utf8");
    return {
      id,
      folder,
      text,
      json: async (name) => JSON.parse(await text(name)) as Json,
      tries: async () => (await readdir(join(folder, "runs")).catch(() => [])).filter((name) => /^\d+-\d+-.+-\d+\.json$/.test(name)).sort(),
    };
  });
}

/** The only comparison there is. */
export async function onlyComparison(repo: PullRepo): Promise<Kept> {
  const [kept, ...others] = await comparisons(repo);
  if (kept === undefined || others.length > 0) throw new Error(`${String(others.length + (kept === undefined ? 0 : 1))} comparisons are kept`);
  return kept;
}

/** Why `outcome` is not a refusal with `code`, else nothing. */
export function notRefused({ code: exit, said }: Pick<Outcome, "code" | "said">, code: string, wanted = 1): string[] {
  const faults = exit === wanted ? [] : [`exit code ${String(exit)}`];
  // `COMPARE_MODEL` is the start of another code.
  if (!new RegExp(`\\b${code}\\b`).test(said)) faults.push(`no ${code}`);
  return faults.length === 0 ? [] : [...faults, said];
}

/** A medium finding on line 2 of `file`. */
export const medium = (title: string, file = GUIDE_FILE): Json => ({ ...findings().guide, title, severity: "medium", where: [{ file, line: 2, quote: "Halve every number, whole or not." }] });
export const reasonOf = (title: string): string => `The author showed that this is false: ${title}`;

/** Keeps a journal of the pull request `pr` in which these findings were withdrawn on this day of December 2026. */
export async function keepWithdrawn(repo: PullRepo, pr: number, day: number, items: readonly Json[]): Promise<void> {
  const named = items.map((item, index): Json => ({ ...item, id: `R1-${String(index + 1)}` }));
  const rechecks = named.map((item) => ({ id: item["id"], result: "withdrawn", evidence: reasonOf(String(item["title"])) }));
  const journal = new JournalBuilder({ pr, day })
    .round({ round: 1, head: HEAD, review: { ...cleanReview(), findings: named } })
    .round({ round: 2, head: HEAD, review: { ...cleanReview(), rechecks, missed_low: [] } });
  await keepJournal(repo, pr, new Map([...journal.files, ["journal.jsonl", Buffer.from(journal.text)]]));
}

export async function keepJournal(repo: PullRepo, pr: number, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
  const folder = join(repo.records, `pr-${String(pr)}`);
  await mkdir(folder, { mode: 0o700 });
  for (const [name, bytes] of files) await writeFile(join(folder, name), bytes, { mode: 0o600 });
}

/** What the fact `withdrawn-findings` of a facts file holds; undefined without this fact. */
export function memoryOf(facts: string): Json | undefined {
  const fact = (JSON.parse(facts) as { readonly facts: readonly Json[] }).facts.find((item) => item["name"] === "withdrawn-findings");
  return fact === undefined ? undefined : (JSON.parse(String(fact["value"])) as Json);
}
