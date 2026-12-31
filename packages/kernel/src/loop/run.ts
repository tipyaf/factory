import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { branchExists, git } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, GATES_FILE, OVERRIDES_FILE, parseJsonLines, type Actor, type OverrideRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { planRetry, storyBodyChanged } from "../story/retry.ts";
import { openDispute } from "../story/dispute.ts";
import { answersOf } from "../story/question.ts";
import { restartSuffix } from "../story/restart.ts";
import { nextAfterGreen, openDefect, type AnswerRecord, pausedUntil, planRun } from "../story/run.ts";
import type { TimedStep } from "../measure/times.ts";
import { currentReview, reviewClosed } from "../story/review.ts";
import { hasStep, liveSteps, type StepRecord } from "../story/steps.ts";
import { skippedField } from "../story/green.ts";
import { adoptCommits } from "./adopt.ts";
import { arbitrateStep } from "./arbitrate.ts";
import { appendDefect } from "./diagnose.ts";
import { fixStep } from "./fix.ts";
import { greenStep } from "./green.ts";
import { finishLanding, landStep, storyCommits } from "./land.ts";
import { redStep } from "./red.ts";
import { timedStep } from "./stopwatch.ts";
import { reviewStep } from "./review.ts";
import { startStory, type Clock, type StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { branchPathProblems } from "./story-paths.ts";

const QUESTIONS_FILE = ".factory/state/questions.jsonl";
/** The steps whose developer may open a dispute. */
const DISPUTED_STEPS = new Set(["green", "fix"]);

export type RunEntry =
  | { readonly name: string; readonly outcome: StepOutcome }
  | { readonly name: string; readonly skipped: string }
  | { readonly name: "adopted"; readonly record: string; readonly commit: string; readonly skipped?: readonly string[] };

export interface StoryRun {
  readonly ok: boolean;
  readonly landed: boolean;
  readonly entries: readonly RunEntry[];
}

export async function readOverrides(root: string): Promise<OverrideRecord[]> {
  return parseJsonLines<OverrideRecord>((await nodeFs.readText(join(root, OVERRIDES_FILE))) ?? "");
}

export async function readAnswers(root: string): Promise<AnswerRecord[]> {
  return answersOf(parseJsonLines<Record<string, unknown>>((await nodeFs.readText(join(root, QUESTIONS_FILE))) ?? ""));
}

function defectProblems(target: string, defect: StepRecord, integrationBranch: string): Problem[] {
  const message = `${target} has an open ${defect.kind ?? "unknown"} defect from ${defect.at}; clear it with fx story retry ${target} --reason "<text>" --cause <code|test|spec|environment|kernel>${restartSuffix(defect.kind, target, integrationBranch)}`;
  return [problem("DEFECT_OPEN", message, 1)];
}

/**
 * Runs a step; before green or the fix round, an open dispute goes to the arbitration first (REQ-009/S-6; hotfix
 * during REQ-015/S-4: the fix round's developer may dispute a test too).
 */
async function runWithDisputes(
  context: StoryContext,
  clock: Clock,
  name: string,
  step: (story: StoryContext, clock: Clock) => Promise<StepOutcome>,
  entries: RunEntry[],
): Promise<StepOutcome> {
  if (DISPUTED_STEPS.has(name) && openDispute(await readSteps(context.root), context.target) !== undefined) {
    const arbitration = await arbitrateStep(context, clock);
    entries.push({ name: "arbitrate", outcome: arbitration });
    if (!arbitration.ok) return arbitration;
  }
  return step(context, clock);
}

/** Start, red, green and land, resuming from git and state records only (REQ-004/S-7). */
export async function runStory(context: StoryContext, clock: Clock): Promise<StoryRun> {
  const { root, target } = context;
  const finished = await finishLanding(context, clock);
  if (finished !== undefined) return { ok: finished.ok, landed: false, entries: [{ name: "land", outcome: finished }] };
  if (hasStep(await readSteps(root), target, "landed")) return { ok: true, landed: true, entries: [] };
  const timed = { root, level: context.config.level, target, clock };
  const { adopted, moved } = await timedStep(
    { ...timed, step: "adopt" },
    () => adoptCommits(context, clock),
    (result, ranChecks) => ((result?.adopted.length ?? 0) > 0 || ranChecks ? result?.moved.length === 0 : undefined),
  );
  const entries: RunEntry[] = adopted.map((item) => ({ name: "adopted", record: item.step, commit: item.commit, ...skippedField(item.skipped) }));
  const stop = (problems: readonly Problem[]): StoryRun => ({ ok: false, landed: false, entries: [...entries, { name: "run", outcome: { ok: false, problems } }] });
  const steps = await readSteps(root);
  const until = pausedUntil(steps, target, clock());
  if (until !== undefined) return stop([problem("STORY_PAUSED", `${target} is paused by the usage limit until ${until}`, 1)]);
  const defect = openDefect(steps, await readOverrides(root), target, await readAnswers(root));
  if (defect !== undefined) return stop(defectProblems(target, defect, context.names.integrationBranch));
  const refused = moved.length > 0 ? moved : await branchPathProblems(context);
  if (refused.length > 0) return stop(await appendDefect(context, clock, "branch_moved", refused));
  const start = await startStory(context, clock);
  entries.push({ name: "start", outcome: start });
  if (!start.ok) return { ok: false, landed: false, entries };
  const current = await readSteps(root);
  const plan = planRun(target, (await storyCommits(context)).map((commit) => commit.subject));
  const later: [TimedStep, boolean, string, (story: StoryContext, clock: Clock) => Promise<StepOutcome>][] = [["red", plan.red, "red commit found", redStep]];
  if (context.kind !== "tests") later.push(["green", plan.green, "green commit found", greenStep]);
  if (context.config.review && context.kind !== "tests") {
    later.push(["review", currentReview(current, target) === undefined, "review record found", reviewStep]);
    later.push(["fix", !reviewClosed(current, target), "review closed", fixStep]);
  }
  later.push(["land", true, "", landStep]);
  for (const [name, needed, reason, step] of later) {
    if (!needed) {
      entries.push({ name, skipped: reason });
      continue;
    }
    const work = async (): Promise<StepOutcome> => {
      let ended = await runWithDisputes(context, clock, name, step, entries);
      while (!ended.ok && DISPUTED_STEPS.has(name) && ended.problems.some((item) => item.code === "DISPUTE_OPEN")) {
        ended = await runWithDisputes(context, clock, name, step, entries);
      }
      return ended;
    };
    // A fix round with nothing to fix is a step skipped: it has no line.
    const idle = name === "fix" && reviewClosed(await readSteps(root), target);
    const outcome = idle ? await work() : await timedStep({ ...timed, step: name }, work, (ended) => ended?.ok === true);
    entries.push({ name, outcome });
    if (!outcome.ok) return { ok: false, landed: false, entries };
  }
  return { ok: true, landed: false, entries };
}

/** Lines of `fx story status`: the current step and the open defect, if any. */
export async function storyStatus(context: StoryContext): Promise<string[]> {
  const { root, target, names, config } = context;
  const steps = await readSteps(root);
  if (hasStep(steps, target, "landed")) return [`${target}: landed`];
  let next = "start";
  if (await branchExists(root, names.storyBranch)) {
    const plan = planRun(target, (await storyCommits(context)).map((commit) => commit.subject));
    next = plan.red ? "red" : context.kind === "tests" ? "land" : plan.green ? "green" : config.review ? nextAfterGreen(steps, target) : "land";
  }
  const lines = [`${target}: next step ${next}`];
  const defect = openDefect(steps, await readOverrides(root), target, await readAnswers(root));
  if (defect !== undefined) {
    lines.push(`open defect: ${defect.kind ?? "unknown"} from ${defect.at}`);
    for (const item of defect.problems ?? []) lines.push(`  ${item.code} ${item.message}`);
    if (defect.diagnosis !== undefined && defect.diagnosis !== null) {
      lines.push(`  diagnosis: ${defect.diagnosis.cause}`, `    ${defect.diagnosis.summary}`, `    recommendation: ${defect.diagnosis.recommendation}`);
    }
  }
  const until = pausedUntil(steps, target, new Date().toISOString());
  if (until !== undefined) lines.push(`paused until ${until}`);
  const dispute = openDispute(steps, target);
  if (dispute !== undefined) lines.push(`open dispute ${String(dispute.n)}: ${dispute.criterion ?? "unknown"}`);
  return lines;
}

/** Clears the open defect with a `build` override record and an overridden gate record (REQ-004/S-7, REQ-006/S-2). */
export async function retryStory(context: StoryContext, reason: string, cause: string, clock: Clock, actor?: Actor, newReview = false, keepRed = false): Promise<StepOutcome> {
  const { root, target, config } = context;
  const name = (await git(["config", "user.name"], root)).stdout.trim();
  const steps = await readSteps(root);
  const red = liveSteps(steps).findLast((record) => record.target === target && record.step === "red");
  const plan = planRetry({
    steps,
    bodyChangedSinceRed: red !== undefined && storyBodyChanged(red.story, context.storyText),
    keepRed,
    overrides: await readOverrides(root),
    target,
    reason,
    cause,
    newReview,
    ...(actor === undefined ? {} : { actor }),
    by: name === "" ? "unknown" : name,
    level: config.level,
    at: clock(),
  });
  if (!plan.ok) return { ok: false, problems: plan.problems };
  await appendRecord(join(root, OVERRIDES_FILE), plan.override);
  await appendRecord(join(root, GATES_FILE), plan.gate);
  if (plan.superseded === undefined) return { ok: true, detail: "defect cleared" };
  await appendStep(root, plan.superseded);
  return { ok: true, detail: "defect cleared, review superseded" };
}
