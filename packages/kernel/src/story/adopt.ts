import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { planFixRound } from "./fix.ts";
import { openDispute } from "./dispute.ts";
import { isHostTest } from "./host-tests.ts";
import { DECLARATION_FILE } from "./land.ts";
import { isUnder } from "./red.ts";
import { pathsOutsideWritable } from "./spec-stage.ts";
import { hasStep, liveSteps, type StepRecord } from "./steps.ts";
import { localOnlyRecords } from "./sync.ts";

const FACTS = "Fx-Record: ";

/** A kernel commit message holding the facts that git does not have; the subject stays as it is. Pure. */
export function recordMessage(subject: string, facts: Readonly<Record<string, unknown>>): string {
  return `${subject}\n\n${FACTS}${JSON.stringify(facts)}`;
}

export interface KernelCommit {
  readonly commit: string;
  /** The whole message. */
  readonly message: string;
}

export interface TestTitle {
  readonly file: string;
  readonly title: string;
}

export interface RoundFacts {
  readonly changedTests?: readonly TestTitle[];
  readonly supportChanged?: readonly string[];
}

/** A record that a commit proves and that is missing. */
export type Adoption =
  | { readonly step: "red"; readonly commit: string; readonly facts: { readonly story: string } }
  | { readonly step: "green"; readonly commit: string; readonly facts: Record<string, never> }
  | { readonly step: "ruling"; readonly commit: string; readonly facts: { readonly n: number } }
  | { readonly step: "review_red"; readonly commit: string; readonly facts: RoundFacts };

function subjectOf(message: string): string {
  return message.split("\n")[0] ?? "";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The object of the `Fx-Record` line; undefined without a line that parses to one. */
function factsOf(message: string): Record<string, unknown> | undefined {
  const line = message.split("\n").slice(1).find((item) => item.startsWith(FACTS));
  if (line === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(line.slice(FACTS.length));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isTestTitle(value: unknown): value is TestTitle {
  return isObject(value) && typeof value["file"] === "string" && typeof value["title"] === "string";
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function roundFacts(facts: Readonly<Record<string, unknown>>): RoundFacts | undefined {
  const { changedTests, supportChanged } = facts;
  if (changedTests !== undefined && !(Array.isArray(changedTests) && changedTests.every(isTestTitle))) return undefined;
  if (supportChanged !== undefined && !(Array.isArray(supportChanged) && supportChanged.every(isText))) return undefined;
  return {
    ...(changedTests === undefined ? {} : { changedTests }),
    ...(supportChanged === undefined ? {} : { supportChanged }),
  };
}

/** The story tip that the latest restart put aside: its commits belong to the abandoned attempt. Pure. */
export function abandonedTip(steps: readonly StepRecord[], target: string): string | undefined {
  return steps.findLast((record) => record.target === target && record.step === "restarted")?.from;
}

/** The tip's records followed by the lines of the main checkout that it lacks, never a rewrite. Pure. */
export function appendedRecords(tip: string, work: string): string {
  const added = localOnlyRecords(work, tip);
  if (added.length === 0) return tip;
  const end = tip === "" || tip.endsWith("\n") ? "" : "\n";
  return `${tip}${end}${added.map((line) => `${line}\n`).join("")}`;
}

/** Whether git no longer knows the worktree, or it lost its `.git`: a removal was cut and only the folder is left. Pure. */
export function removalCut(input: { readonly registered: boolean; readonly dotGit: boolean }): boolean {
  return !input.registered || !input.dotGit;
}

export interface AdoptionInput {
  /** The commits of the story branch that the integration branch lacks, oldest first. */
  readonly commits: readonly KernelCommit[];
  /** The live step records. */
  readonly steps: readonly StepRecord[];
  readonly target: string;
}

/** The missing records that the kernel's commits prove, each once, in the order of the commits. Pure. */
export function adoptions({ commits, steps, target }: AdoptionInput): Adoption[] {
  const subjects = commits.map((item) => subjectOf(item.message));
  const found: Adoption[] = [];
  const red = hasStep(steps, target, "red") ? -1 : subjects.indexOf(`test(${target}): red`);
  const green = hasStep(steps, target, "green") ? -1 : subjects.lastIndexOf(`feat(${target}): green`);
  const review = planFixRound(steps, target, subjects) === "reset" ? subjects.length - 1 : -1;
  const dispute = openDispute(steps, target)?.n;
  const ruled = dispute === undefined ? -1 : subjects.lastIndexOf(`test(${target}): dispute ${String(dispute)}`);
  commits.forEach(({ commit, message }, index) => {
    if (index === green) {
      found.push({ step: "green", commit, facts: {} });
      return;
    }
    const facts = factsOf(message);
    if (facts === undefined) return;
    if (index === red) {
      const { story } = facts;
      if (typeof story === "string") found.push({ step: "red", commit, facts: { story } });
    } else if (index === ruled) {
      if (dispute !== undefined && facts["n"] === dispute) found.push({ step: "ruling", commit, facts: { n: dispute } });
    } else if (index === review) {
      const round = roundFacts(facts);
      if (round !== undefined) found.push({ step: "review_red", commit, facts: round });
    }
  });
  return found;
}

export interface CommitIdentity {
  readonly parent: string;
  readonly tree: string;
}

/** The latest record that the kernel was about to make this very commit (REQ-078/S-4). Pure. */
export function committingRecord(steps: readonly StepRecord[], target: string, adoption: Adoption, commit: CommitIdentity): StepRecord | undefined {
  return steps.findLast(
    (record) =>
      record.target === target &&
      record.step === "committing" &&
      record.of === adoption.step &&
      record.parent === commit.parent &&
      record.tree === commit.tree &&
      (adoption.step !== "ruling" || record.n === adoption.facts.n),
  );
}

/** A red commit with no record that `adoptions` does not list: a merge, or one without a valid `Fx-Record` line. Pure. */
export function unlistedRed(input: AdoptionInput, merges: readonly KernelCommit[]): KernelCommit | undefined {
  const { commits, steps, target } = input;
  if (hasStep(steps, target, "red")) return undefined;
  const isRed = (item: KernelCommit): boolean => subjectOf(item.message) === `test(${target}): red`;
  const merged = merges.find(isRed);
  if (merged !== undefined || adoptions(input).some((adoption) => adoption.step === "red")) return merged;
  return commits.find(isRed);
}

/** The problem of a commit that would need the kernel's record to be adopted. Pure. */
export function unrecordedProblem(target: string, { commit, message }: KernelCommit, step: Adoption["step"]): Problem {
  const found = namedCommit(target, { commit, subject: subjectOf(message) });
  const advice = step === "green" ? "take the commits on top of it off the story branch, so that its checks run again, then run fx story retry" : TAKE_OFF;
  return problem("STORY_BRANCH_MOVED", `${found} has no record that the kernel made it, so ${step} is not adopted; ${advice}`, 1);
}

/** The subject of the commit that a record follows; undefined for a record that follows none. */
function subjectBehind(record: StepRecord): string | undefined {
  if (record.step === "red") return `test(${record.target}): red`;
  if (record.step === "green") return `feat(${record.target}): green`;
  if (record.step === "review_red") return `test(${record.target}): review`;
  if (record.step === "review_fixed") return `feat(${record.target}): review fix`;
  return record.step === "ruling" && record.verdict === "accepted" ? `test(${record.target}): dispute ${String(record.n)}` : undefined;
}

/** The places of the commits that the records prove: the commit a record names, else the next one with its subject. */
function provenPlaces({ commits, steps, target }: AdoptionInput): number[] {
  const subjects = commits.map((item) => subjectOf(item.message));
  const places: number[] = [];
  for (const record of steps.filter((item) => item.target === target)) {
    const subject = subjectBehind(record);
    if (subject === undefined) continue;
    const named = commits.findIndex((item) => item.commit === record.tests?.commit);
    const place = named === -1 ? subjects.indexOf(subject, Math.max(-1, ...places) + 1) : named;
    if (place !== -1) places.push(place);
  }
  return places;
}

/** The commits to look at before one of them is adopted. */
export interface AdoptionSpan {
  /** The last commit before the adopted one that a record proves; undefined when none does. */
  readonly after?: string;
  /** The next commit that has a record or gets one; undefined when the span goes to the tip of the story branch. */
  readonly before?: string;
}

/** What to look at for one adoption: every commit since the last proven one, those after the adopted one too. Pure. */
export function adoptionSpan(input: AdoptionInput, adoption: Adoption): AdoptionSpan {
  const shas = input.commits.map((item) => item.commit);
  const at = shas.indexOf(adoption.commit);
  const known = [...provenPlaces(input), ...adoptions(input).map((item) => shas.indexOf(item.commit))];
  const after = shas[Math.max(-1, ...known.filter((place) => place < at))];
  const before = shas[Math.min(shas.length, ...known.filter((place) => place > at))];
  return { ...(after === undefined ? {} : { after }), ...(before === undefined ? {} : { before }) };
}

/** A commit of a span with what it changes outside the writable paths. */
export interface StrayCommit {
  readonly commit: string;
  readonly subject: string;
  readonly outside: readonly string[];
}

/** One problem per commit that a person must judge before the record of `step` is written. Pure. */
export function strayProblems(target: string, step: Adoption["step"], strays: readonly StrayCommit[]): Problem[] {
  return strays.map(({ commit, subject, outside }) => {
    const found = `commit ${commit.slice(0, 7)} "${subject}" of ${target} changes ${outside.join(", ")}, outside the writable paths of the ${step} step`;
    const keep = step === "green" ? "name the paths in predicted_files with fx spec amend to keep it, or " : "";
    return problem("STORY_BRANCH_MOVED", `${found}, so ${step} is not adopted; ${keep}take it off the story branch, then run fx story retry`, 1);
  });
}

export interface JudgedCommit {
  /** The full object id. */
  readonly commit: string;
  readonly subject: string;
  readonly parents: number;
  readonly paths: readonly string[];
}

export interface PathRights {
  readonly target: string;
  readonly componentPath: string;
  /** The patterns of `greenWritablePaths`. */
  readonly developer: readonly string[];
  /** What the red may write outside `test/`. */
  readonly red: readonly string[];
}

type Author = "red" | "tests" | "developer";

function authorOf(subject: string, target: string): Author {
  if (subject === `test(${target}): red`) return "red";
  const dispute = `test(${target}): dispute `;
  if (subject === `test(${target}): review` || (subject.startsWith(dispute) && /^\d+$/.test(subject.slice(dispute.length)))) return "tests";
  return "developer";
}

/** The paths that neither the developer nor a person adding a host test may change. Pure. */
export function outsideDeveloperPaths(paths: readonly string[], rights: PathRights): string[] {
  const others = paths.filter((path) => !isHostTest(path, rights.componentPath) || DECLARATION_FILE.test(path));
  return pathsOutsideWritable(others, rights.developer);
}

function outsideAuthorPaths({ subject, paths }: JudgedCommit, rights: PathRights): string[] {
  const author = authorOf(subject, rights.target);
  if (author === "developer") return outsideDeveloperPaths(paths, rights);
  const tests = `${rights.componentPath}/test/**`;
  return pathsOutsideWritable(paths, author === "red" ? [tests, ...rights.red] : [tests]);
}

/** One entry per commit that changes a path its author may not write, or whose changes cannot be read. Pure. */
export function strayStoryCommits(commits: readonly JudgedCommit[], rights: PathRights): StrayCommit[] {
  return commits.flatMap((judged) => {
    // git lists no path for a merge of more than two parents.
    const octopus = judged.parents > 2;
    const outside = octopus ? [] : outsideAuthorPaths(judged, rights);
    return octopus || outside.length > 0 ? [{ commit: judged.commit, subject: judged.subject, outside }] : [];
  });
}

function namedCommit(target: string, { commit, subject }: { readonly commit: string; readonly subject: string }): string {
  return `commit ${commit.slice(0, 7)} "${subject}" of ${target}`;
}

const TAKE_OFF = "take it off the story branch, then run fx story retry";

/** The problems of the refused commits of the story branch. Pure. */
export function strayStoryProblems(strays: readonly StrayCommit[], rights: PathRights): Problem[] {
  return strays.map((stray) => {
    const { subject, outside } = stray;
    const found = namedCommit(rights.target, stray);
    if (outside.length === 0) return problem("STORY_BRANCH_MOVED", `${found} is a merge of more than two parents, whose own changes cannot be read; ${TAKE_OFF}`, 1);
    const keepable = authorOf(subject, rights.target) === "developer" && !outside.some((path) => isUnder(path, `${rights.componentPath}/test`));
    const keep = keepable ? "name the paths in predicted_files with fx spec amend to keep them, or " : "";
    return problem("STORY_BRANCH_MOVED", `${found} changes ${outside.join(", ")}, outside what its author may write; ${keep}${TAKE_OFF}`, 1);
  });
}

/** One problem per commit whose subject is none that the story loop gives. Pure. */
export function outsideLoopProblems(commits: readonly JudgedCommit[], target: string): Problem[] {
  const developer = [`feat(${target}): green`, `feat(${target}): review fix`];
  return commits
    .filter(({ subject }) => authorOf(subject, target) === "developer" && !developer.includes(subject))
    .map((judged) => problem("STORY_BRANCH_MOVED", `${namedCommit(target, judged)} was made outside the story loop; ${TAKE_OFF}`, 1));
}

export interface MergeCommit {
  readonly parents: readonly string[];
  readonly subject: string;
}

/** Whether a landing merge of the target took the story branch at `tip`. Pure. */
export function landedMerge(merges: readonly MergeCommit[], target: string, tip: string): boolean {
  return merges.some((merge) => merge.subject === `land(${target})` && merge.parents[1] === tip);
}

export interface StateCommitInput {
  readonly target: string;
  /** Every step record of `steps.jsonl` at the integration tip. */
  readonly tipSteps: readonly StepRecord[];
  readonly checklistAtTip: boolean;
  readonly checklistWritten: boolean;
}

/** Whether the integration tip lacks the `landed` record or the `build` checklist of the landed story. Pure. */
export function stateCommitMissing({ target, tipSteps, checklistAtTip, checklistWritten }: StateCommitInput): boolean {
  return !hasStep(liveSteps(tipSteps), target, "landed") || (checklistWritten && !checklistAtTip);
}
