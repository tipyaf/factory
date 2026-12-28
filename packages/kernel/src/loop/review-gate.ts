import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { problemText, Stop } from "../cli/review-lint-main.ts";
import { scoreVersions } from "../check/review-compare.ts";
import { casesOfKind, changeKind, gateAnswer, measureOf, settingAnswer, type GateAnswer, type GateInput, type Measured, type ReviewKind, type VersionOfNow } from "../check/review-gate.ts";
import { lastRecord, stateNow, type Entry, type KeptEntry } from "../check/review-journal.ts";
import { gatePrint, type Comparison, type SetCase } from "../check/review-set.ts";
import { git } from "../git/git.ts";
import { COMPARISON_ID, ifAbsent, keptCases, keptComparison, keptLabels, keptTrials, PROJECT, records, reviewSection, settingsOf, textsOf } from "./review-compare.ts";
import { blobText, changedFiles } from "./review-inputs.ts";
import { joinProof } from "./review-join.ts";
import { loadJournal, pullFolder } from "./review-journal.ts";
import { MAIN } from "./review-pull.ts";
import { sound } from "./review-run.ts";

interface Asked {
  readonly pr: number;
  readonly head: string;
}

const refused = (why: string): GateAnswer => ({ answer: "refused", why });

async function lacks(root: string, commit: string): Promise<boolean> {
  return (await git(["cat-file", "-e", `${commit}^{commit}`], root)).code !== 0;
}

async function needed(root: string, commit: string): Promise<void> {
  if (await lacks(root, commit)) throw new Error(`the clone has no commit ${commit}`);
}

async function journalEntries(pr: number): Promise<readonly Entry[]> {
  const { folder } = sound(await pullFolder(process.env["FX_REVIEW_RECORDS"], pr));
  return sound(await loadJournal(folder)).entries;
}

async function versionOfNow(root: string, main: string, section: unknown, kind: ReviewKind): Promise<VersionOfNow> {
  const { model, effort } = settingsOf(section)[kind];
  return { ...(await textsOf(root, main)), model, effort };
}

async function kindOf(root: string, main: string, head: string, entries: readonly Entry[]): Promise<ReviewKind> {
  const merged = await git(["merge-base", main, head], root);
  if (merged.code !== 0) throw new Error(`${head} and origin/main have no merge base`);
  return changeKind(sound(await changedFiles(root, merged.stdout.trim(), head)).files, lastRecord(entries)?.content);
}

async function comparisonsOf(folder: string): Promise<Comparison[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(ifAbsent([]));
  const found: Comparison[] = [];
  for (const entry of entries) {
    if (!COMPARISON_ID.test(entry.name) || entry.isFile()) continue;
    const comparison = await keptComparison(join(folder, entry.name));
    if (comparison === undefined) continue;
    // The runs and the labels are read from the folder that the id names.
    if (comparison.id !== entry.name) throw new Error(`the comparison in the folder ${entry.name} has the id ${comparison.id}`);
    found.push(comparison);
  }
  return found;
}

/** The counts of one comparison of the measure; both null when a run or a label is missing. */
async function scored(root: string, folder: string, comparison: Comparison, kind: ReviewKind): Promise<Measured> {
  await needed(root, comparison.set_commit);
  const [cases, runs, labels] = [await keptCases(root, comparison), await keptTrials(folder), await keptLabels(folder)];
  const counted = (chosen: readonly SetCase[]) => {
    const result = scoreVersions({ comparison, cases: chosen, runs, labels });
    return "problems" in result ? null : result.versions;
  };
  return { comparison, all: counted(cases), of_kind: counted(casesOfKind(cases, runs, kind)) };
}

/** Every comparison, with the counts of those of a measure that started with the threshold of now. */
async function measured(root: string, section: unknown, version: VersionOfNow, kind: ReviewKind): Promise<Measured[]> {
  const folder = await records();
  const comparisons = await comparisonsOf(folder);
  const measure = measureOf(comparisons, version);
  const print = gatePrint(section);
  const counted = "print" in print && measure[0]?.gate_sha256 === print.print ? measure : [];
  const found: Measured[] = [];
  for (const comparison of comparisons) {
    const item = counted.includes(comparison) ? await scored(root, join(folder, comparison.id), comparison, kind) : { comparison, all: null, of_kind: null };
    found.push(item);
  }
  return found;
}

/** `joinProof` would fetch a commit that the clone lacks. */
async function joinOf(root: string, from: string, head: string, reviewedBase: string): ReturnType<typeof joinProof> {
  await needed(root, from);
  await needed(root, reviewedBase);
  return joinProof(root, from, head, reviewedBase);
}

async function ofJournal(root: string, entries: readonly Entry[], head: string): Promise<Pick<GateInput, "records" | "state" | "kept" | "join">> {
  const last = lastRecord(entries);
  const after = last === undefined ? [] : entries.slice(entries.indexOf(last));
  const kept = after.findLast((entry): entry is KeptEntry => entry.kind === "kept" && entry.head === head);
  const reviewedBase = last?.content.envelope.merge_base;
  return {
    records: entries.flatMap((entry) => (entry.kind === "record" ? [entry.content] : [])),
    state: stateNow(entries, last?.head ?? head),
    kept,
    join: kept === undefined || reviewedBase === undefined ? undefined : await joinOf(root, kept.from, head, reviewedBase),
  };
}

async function answered(root: string, { pr, head }: Asked): Promise<GateAnswer> {
  // Without `^{commit}`, the sha is given even when the clone lacks the commit.
  const found = await git(["rev-parse", "--verify", MAIN], root);
  if (found.code !== 0) return refused("the clone has no origin/main");
  const main = found.stdout.trim();
  await needed(root, main);
  // The reader of the section takes an absent file for an empty one.
  if ((await blobText(root, main, PROJECT)) === undefined) return refused(`origin/main has no ${PROJECT}`);
  const setting = await reviewSection(root, main);
  const first = settingAnswer(setting);
  if (first !== undefined) return first;
  await needed(root, head);
  const held = (await git(["merge-base", "--is-ancestor", head, main], root)).code;
  if (held !== 1) return refused(held === 0 ? "origin/main holds the head already" : `${head} cannot be compared with origin/main`);
  const entries = await journalEntries(pr);
  const kind = await kindOf(root, main, head, entries);
  const version = await versionOfNow(root, main, setting, kind);
  const comparisons = await measured(root, setting, version, kind);
  return gateAnswer({ setting, version, comparisons, head, ...(await ofJournal(root, entries, head)) });
}

const reason = (error: unknown): string => {
  if (error instanceof Stop) return error.problems.map(problemText).join("; ");
  return error instanceof Error ? error.message : String(error);
};

/** A partial clone would fetch what it lacks as soon as git is asked for it. */
async function withoutLazyFetch<T>(read: () => Promise<T>): Promise<T> {
  const before = process.env["GIT_NO_LAZY_FETCH"];
  process.env["GIT_NO_LAZY_FETCH"] = "1";
  try {
    return await read();
  } finally {
    if (before === undefined) delete process.env["GIT_NO_LAZY_FETCH"];
    else process.env["GIT_NO_LAZY_FETCH"] = before;
  }
}

/** The whole of `fx review gate`, which only reads; what cannot be read is refused. */
export async function reviewGate(root: string, asked: Asked): Promise<GateAnswer> {
  try {
    return await withoutLazyFetch(() => answered(root, asked));
  } catch (error) {
    return refused(reason(error));
  }
}
