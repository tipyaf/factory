import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { nodeFs } from "../cli/node-fs.ts";
import { problemText, Stop } from "../cli/review-lint-main.ts";
import {
  checkedLabels,
  moneySpent,
  nextTry,
  overAmount,
  plannedTrials,
  scoreVersions,
  toLabel,
  type Labels,
  type Planned,
  type Trial,
  type VersionCounts,
} from "../check/review-compare.ts";
import { textLines } from "../check/review-examine.ts";
import { comparisonFault, labelsFault } from "../check/review-gate.ts";
import { sha256 } from "../check/review-journal.ts";
import { factsText } from "../check/review-run.ts";
import { reviewSettings, type ReviewSettings } from "../check/review-session.ts";
import { gatePrint, olderSchema, parsedCase, parsedVersion, type Comparison, type KeptVersion, type SetCase, type Version } from "../check/review-set.ts";
import { git, gitFailure } from "../git/git.ts";
import { resolveModel } from "../measure/models.ts";
import { loadPriceTables, pickTable } from "../measure/pricing.ts";
import { problem } from "../spec/common.ts";
import { EXIT } from "../cli/registry.ts";
import type { ReviewPorts } from "./review-box.ts";
import { blobText, buildReview, SCHEMA_PATH, TEXT_PATH } from "./review-inputs.ts";
import { keep, keepNew, locked, recordsFolder } from "./review-journal.ts";
import { fetchMissing, MAIN } from "./review-pull.ts";
import { runReview, sound, type ReviewInput, type ReviewOutcome } from "./review-run.ts";

export const PROJECT = ".factory/project.yaml";
const SET_BRANCH = "refs/heads/review-set";
const SET = "refs/remotes/origin/review-set";
export const COMPARISON_ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;

const refusal = (code: string, message: string): Stop => new Stop([problem(code, message, 1)], EXIT.problems);
const usage = (message: string): Stop => new Stop([problem("REVIEW_USAGE", message, 1)], EXIT.usage);
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const succeeds = async (root: string, args: readonly string[]): Promise<boolean> => (await git(args, root)).code === 0;
const ancestor = (root: string, commit: string, of: string): Promise<boolean> => succeeds(root, ["merge-base", "--is-ancestor", commit, of]);

async function fetchMain(root: string): Promise<void> {
  const fetched = await git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/main:${MAIN}`], root);
  if (fetched.code !== 0) throw refusal("REVIEW_GIT", `cannot fetch main: ${gitFailure(fetched)}`);
}

/** The commit of the set of now, which has no commit of `main`. */
async function setCommit(root: string): Promise<string> {
  const found = await git(["ls-remote", "origin", SET_BRANCH], root);
  if (found.code !== 0) throw refusal("REVIEW_GIT", `the remote does not answer for the branch review-set: ${gitFailure(found)}`);
  if (found.stdout.trim() === "") throw refusal("COMPARE_SET_MISSING", "there is no branch review-set");
  const fetched = await git(["fetch", "--quiet", "--no-tags", "origin", `+${SET_BRANCH}:${SET}`], root);
  if (fetched.code !== 0) throw refusal("REVIEW_GIT", `cannot fetch the branch review-set: ${gitFailure(fetched)}`);
  const commit = (await git(["rev-parse", "--verify", SET], root)).stdout.trim();
  if (await succeeds(root, ["merge-base", commit, MAIN])) throw refusal("COMPARE_SET_HISTORY", "the branch review-set has a common commit with main");
  return commit;
}

async function caseOf(root: string, commit: string, path: string): Promise<SetCase> {
  const id = /^cases\/([^/]+)\.json$/.exec(path)?.[1] ?? "";
  const read = parsedCase((await blobText(root, commit, path)) ?? "", id);
  if ("why" in read) throw refusal("COMPARE_CASE_INVALID", `${path}: ${read.why}`);
  return read.value;
}

/** Why the commits and the places of a case are not what it says. */
async function caseFault(root: string, item: SetCase): Promise<string | undefined> {
  const ref = item.planted ? `refs/heads/review-planted/${item.id}` : `refs/pull/${String(item.pr)}/head`;
  await git(["fetch", "--quiet", "--no-tags", "origin", ref], root);
  const corrections = item.defects.flatMap((defect) => defect.corrected_by ?? []);
  await fetchMissing(root, [item.main, item.head, ...corrections]);
  for (const commit of [item.main, item.head]) {
    if (!(await succeeds(root, ["cat-file", "-e", `${commit}^{commit}`]))) return `${commit} cannot be fetched`;
  }
  if (item.planted) {
    const tip = (await git(["ls-remote", "origin", ref], root)).stdout.split("\t")[0];
    if (tip !== item.head) return `the head is not on ${ref}`;
  }
  for (const commit of corrections) {
    if (!(await ancestor(root, commit, MAIN))) return `${commit} is not a commit of main`;
    if ((await ancestor(root, commit, item.main)) || (await ancestor(root, commit, item.head))) return `${commit} is in the case already`;
  }
  for (const { file, to } of item.defects.flatMap((defect) => defect.where)) {
    const text = await blobText(root, item.head, file);
    if (text === undefined || textLines(text).length < to) return `the head has no line ${String(to)} of ${file}`;
  }
  return undefined;
}

async function readSet(root: string, commit: string): Promise<SetCase[]> {
  const listed = await git(["ls-tree", "-r", "-z", "--name-only", "--full-tree", commit, "--", "cases"], root);
  const paths = listed.stdout.split("\0").filter((path) => path !== "");
  if (paths.length === 0) throw refusal("COMPARE_SET_MISSING", "the branch review-set has no case");
  const cases: SetCase[] = [];
  for (const path of paths) {
    const item = await caseOf(root, commit, path);
    const why = await caseFault(root, item);
    if (why !== undefined) throw refusal("COMPARE_CASE_INVALID", `${item.id}: ${why}`);
    cases.push(item);
  }
  return cases;
}

export async function reviewSection(root: string, commit: string): Promise<unknown> {
  try {
    return (parse((await blobText(root, commit, PROJECT)) ?? "") as { readonly review?: unknown } | null)?.review;
  } catch {
    throw refusal("REVIEW_SETTINGS", `${PROJECT} of ${commit} is not valid YAML`);
  }
}

type Settings = Readonly<Record<"code" | "documents", ReviewSettings>>;

export function settingsOf(section: unknown): Settings {
  return { code: sound(reviewSettings(section, "code"), EXIT.problems), documents: sound(reviewSettings(section, "documents"), EXIT.problems) };
}

/** The sha256 of the text and of the schema of a version. */
export async function textsOf(root: string, commit: string): Promise<Pick<KeptVersion, "text_sha256" | "schema_sha256">> {
  const [text, schema] = [await blobText(root, commit, TEXT_PATH), await blobText(root, commit, SCHEMA_PATH)];
  if (text === undefined) throw refusal("REVIEW_TEXT", `${commit} has no ${TEXT_PATH}`);
  if (schema === undefined || olderSchema(schema)) throw refusal("REVIEW_SCHEMA", `the schema of ${commit} is absent or too old for a comparison`);
  return { text_sha256: sha256(text), schema_sha256: sha256(schema) };
}

async function resolved(root: string, version: Version, at: string): Promise<KeptVersion> {
  const tables = version.model.includes("@") ? (await loadPriceTables(root, nodeFs)).tables : [];
  const model = resolveModel("review", version.model, pickTable(tables, at), at.slice(0, 7));
  if ("problem" in model) throw new Stop([model.problem], EXIT.problems);
  await fetchMissing(root, [version.text]);
  const found = await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${version.text}^{commit}`], root);
  if (found.code !== 0) throw refusal("REVIEW_COMMIT", `${version.text} is not a commit of the repository`);
  const text = found.stdout.trim();
  return { text, model: model.model, effort: version.effort, mode: version.mode, ...(await textsOf(root, text)) };
}

export async function records(): Promise<string> {
  return join(sound(await recordsFolder(process.env["FX_REVIEW_RECORDS"]), EXIT.problems).folder, "comparisons");
}

async function ownFolder(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
}

/** Gives `value` for what does not exist; any other error of a read is thrown. */
export const ifAbsent = <T>(value: T) => (error: unknown): T => {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return value;
  throw error;
};

export async function keptTrials(folder: string): Promise<Trial[]> {
  const names = await readdir(join(folder, "runs")).catch(ifAbsent([]));
  const trials: Trial[] = [];
  for (const name of names.filter((item) => item.endsWith(".json"))) {
    const text = await readFile(join(folder, "runs", name), "utf8");
    try {
      trials.push(JSON.parse(text) as Trial);
    } catch {
      throw refusal("COMPARE_RECORD", `${basename(folder)}/runs/${name} is not a whole record (a run cut off while writing it): delete it, then run compare again with --continue; its cost is then no longer counted`);
    }
  }
  return trials;
}

interface Kept {
  readonly folder: string;
  readonly comparison: Comparison;
}

function soundFile(folder: string, name: string, text: string, fault: (value: unknown) => string | undefined): unknown {
  const value: unknown = JSON.parse(text);
  const why = fault(value);
  if (why !== undefined) throw refusal("COMPARE_RECORD", `${basename(folder)}/${name}: ${why}`);
  return value;
}

/** The comparison of `folder`; `undefined` when it never started. */
export async function keptComparison(folder: string): Promise<Comparison | undefined> {
  const text = await readFile(join(folder, "comparison.json"), "utf8").catch(ifAbsent(undefined));
  return text === undefined ? undefined : (soundFile(folder, "comparison.json", text, comparisonFault) as Comparison);
}

export async function keptLabels(folder: string): Promise<Labels | null> {
  const text = await readFile(join(folder, "labels.json"), "utf8").catch(ifAbsent(undefined));
  return text === undefined ? null : (soundFile(folder, "labels.json", text, labelsFault) as Labels);
}

async function load(id: string): Promise<Kept> {
  const folder = join(await records(), id);
  const comparison = COMPARISON_ID.test(id) ? await keptComparison(folder) : undefined;
  if (comparison === undefined) throw refusal("COMPARE_UNKNOWN", `there is no comparison ${id}`);
  return { folder, comparison };
}

/** The cases of a comparison, from the commit of its set. */
export async function keptCases(root: string, { set_commit: commit, cases }: Comparison): Promise<SetCase[]> {
  await fetchMissing(root, [commit]);
  const found: SetCase[] = [];
  for (const id of cases) found.push(await caseOf(root, commit, `cases/${id}.json`));
  return found;
}

/** The input of one trial: nothing of the defects of the case is in it. */
async function trialInput(root: string, settings: Settings, set: SetCase, version: KeptVersion): Promise<ReviewInput> {
  const { main, head, title, description } = set;
  const { model, effort, mode, text } = version;
  const built = await buildReview({
    root, pr: null, trial: true, main, head, text, title, description, facts: factsText([], (value) => value), round: 1, attempt: 1,
    previous: [], answers: null, settings: { model, effort, mode, limit_minutes: settings.documents.minutes },
  });
  const { envelope } = sound(built, EXIT.problems);
  const { minutes, session_usd, total_usd } = settings[envelope.review_kind];
  const from = set.pr === null ? { branch: `review-planted/${set.id}` } : { pr: set.pr };
  return {
    target: { trial: { main, head, text, title, description, from } },
    model, effort, mode,
    limits: { minutes, session_usd, total_usd, other_model: null },
  };
}

/** A trial that could not run says nothing about the review text: the comparison stops. */
function stopOnRunner(id: string, asked: string, { stopped_by: by, stopped, sessions, problems }: ReviewOutcome): void {
  if (by !== "runner") return;
  const other = sessions.find((item) => item.state === "failed" && item.model !== null && item.model !== asked);
  const why = stopped ?? problems.map(problemText).join("; ");
  if (other !== undefined) throw refusal("COMPARE_MODEL_ANSWERED", `${id}: ${String(other.model)} answered, not ${asked}`);
  throw refusal("COMPARE_TRIAL_FAILED", `${id}: ${why}`);
}

async function oneTrial(root: string, kept: Kept, settings: Settings, set: SetCase, planned: Planned, maxUsd: number, ports: ReviewPorts): Promise<void> {
  const { folder, comparison } = kept;
  const version = comparison.versions[planned.version];
  if (version === undefined) throw new Error("a trial has no version");
  const input = await trialInput(root, settings, set, version);
  const spent = moneySpent(await keptTrials(folder));
  if (overAmount(spent, input.limits.total_usd, version.mode, maxUsd)) {
    throw refusal("COMPARE_BUDGET", `${comparison.id}: ${String(spent)} USD are spent, and one more trial could pass ${String(maxUsd)} USD`);
  }
  const logs: string[] = [];
  const outcome = await runReview(root, input, ports, (log) => logs.push(log));
  const prefix = `${String(planned.run)}-${String(planned.version)}-${planned.case}`;
  const number = nextTry(await readdir(join(folder, "runs")), prefix);
  const name = `${prefix}-${String(number)}`;
  for (const [index, log] of logs.entries()) await keepNew(join(folder, "runs", `${name}-log-${String(index + 1)}.jsonl`), log);
  const trial: Trial = { format: 1, run: planned.run, version: planned.version, case: planned.case, try: number, outcome };
  await keepNew(join(folder, "runs", `${name}.json`), json(trial));
  stopOnRunner(comparison.id, version.model, outcome);
}

/** Runs the trials that are missing or not done, then writes what is to label. */
async function runTrials(root: string, kept: Kept, cases: readonly SetCase[], maxUsd: number, ports: ReviewPorts): Promise<void> {
  const { folder, comparison } = kept;
  const settings = settingsOf(await reviewSection(root, comparison.main));
  const done = await locked(folder, async () => {
    await ownFolder(join(folder, "runs"));
    for (const planned of plannedTrials(comparison, await keptTrials(folder))) {
      const set = cases.find((item) => item.id === planned.case);
      if (!planned.done && set !== undefined) await oneTrial(root, kept, settings, set, planned, maxUsd, ports);
    }
    await keep(folder, "to-label.json", json({ format: 1, findings: toLabel(cases, await keptTrials(folder)) }));
    return {};
  });
  sound(done, EXIT.problems);
}

export interface CompareAsked {
  readonly versions: readonly string[];
  readonly runs: number;
  readonly maxUsd: number;
  /** All the cases of the set when not given. */
  readonly cases: readonly string[] | undefined;
}

export async function compareRun(root: string, asked: CompareAsked, ports: ReviewPorts): Promise<string> {
  const written = asked.versions.map((item) => {
    const version = parsedVersion(item);
    if (version === undefined) throw usage(`a version is <commit>:<model>:<effort>:<mode>, not ${item}`);
    return version;
  });
  const folder = await records();
  await fetchMain(root);
  const main = (await git(["rev-parse", "--verify", MAIN], root)).stdout.trim();
  const commit = await setCommit(root);
  const set = await readSet(root, commit);
  const section = await reviewSection(root, main);
  const gate = gatePrint(section);
  if ("why" in gate) throw refusal("COMPARE_THRESHOLD", gate.why);
  settingsOf(section);

  const now = ports.now().toISOString();
  const versions: KeptVersion[] = [];
  for (const version of written) versions.push(await resolved(root, version, now));
  const distinct = new Set(versions.map(({ text, model, effort, mode }) => `${text}:${model}:${effort}:${mode}`));
  if (distinct.size !== versions.length) throw usage("two versions are equal");
  if (new Set(versions.map((item) => item.model)).size > 1) throw refusal("COMPARE_MODEL", "all versions ask for the same model");

  const all = set.map((item) => item.id);
  const cases = asked.cases ?? all;
  const unknown = cases.find((id) => !all.includes(id));
  if (unknown !== undefined || new Set(cases).size !== cases.length) throw usage(`--cases names each case of the set once, not ${unknown ?? cases.join(",")}`);

  const id = `${now.replace(/[-:]|\.\d+/g, "")}-${randomBytes(4).toString("hex")}`;
  const comparison: Comparison = {
    format: 1, id, started_at: now, main, gate_sha256: gate.print, set_commit: commit,
    set_cases: set.filter((item) => !item.planted).map((item) => item.id), cases, runs: asked.runs, versions,
  };
  const kept = { folder: join(folder, id), comparison };
  await ownFolder(folder);
  await ownFolder(kept.folder);
  await keepNew(join(kept.folder, "comparison.json"), json(comparison));
  await runTrials(root, kept, set, asked.maxUsd, ports);
  return id;
}

export async function compareContinue(root: string, id: string, maxUsd: number, ports: ReviewPorts): Promise<string> {
  const kept = await load(id);
  const { comparison } = kept;
  await fetchMain(root);
  if ((await setCommit(root)) !== comparison.set_commit) throw refusal("COMPARE_CHANGED", "the set changed since the comparison started");
  const set = await readSet(root, comparison.set_commit);
  await fetchMissing(root, [comparison.main, ...comparison.versions.map((item) => item.text)]);
  for (const version of comparison.versions) {
    const now = await textsOf(root, version.text);
    if (now.text_sha256 !== version.text_sha256 || now.schema_sha256 !== version.schema_sha256) throw refusal("COMPARE_CHANGED", `the text of ${version.text} changed`);
  }
  await runTrials(root, kept, set, maxUsd, ports);
  return id;
}

export async function compareLabel(root: string, id: string, text: string, by: string): Promise<void> {
  const { folder, comparison } = await load(id);
  const runs = await keptTrials(folder);
  if (plannedTrials(comparison, runs).some((item) => !item.done)) throw refusal("COMPARE_RUNS_MISSING", "a trial is missing or not done: run it with `--continue`");
  const cases = await keptCases(root, comparison);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw refusal("COMPARE_LABELS", "the file is not JSON");
  }
  const { labels } = sound(checkedLabels(value, toLabel(cases, runs), cases), EXIT.problems);
  const kept: Labels = { format: 1, by, at: new Date().toISOString(), labels };
  await keep(folder, "labels.json", json(kept));
}

export async function compareShow(root: string, id: string): Promise<{ readonly comparison: Comparison; readonly versions: readonly VersionCounts[] }> {
  const { folder, comparison } = await load(id);
  const labels = await keptLabels(folder);
  const scored = scoreVersions({ comparison, cases: await keptCases(root, comparison), runs: await keptTrials(folder), labels });
  return { comparison, versions: sound(scored, EXIT.problems).versions };
}
