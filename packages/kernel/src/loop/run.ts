import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { MIN_REASON_LENGTH } from "../gate/override.ts";
import { branchExists, git } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { appendRecord, OVERRIDES_FILE, parseJsonLines, type OverrideRecord } from "../state/records.ts";
import { readSteps } from "../state/steps.ts";
import { openDefect, planRun } from "../story/run.ts";
import { hasStep, type StepRecord } from "../story/steps.ts";
import { greenStep } from "./green.ts";
import { landStep, storyCommits } from "./land.ts";
import { redStep } from "./red.ts";
import { startStory, type Clock, type StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";

export type RunEntry = { readonly name: string; readonly outcome: StepOutcome } | { readonly name: string; readonly skipped: string };

export interface StoryRun {
  readonly ok: boolean;
  readonly landed: boolean;
  readonly entries: readonly RunEntry[];
}

async function readOverrides(root: string): Promise<OverrideRecord[]> {
  return parseJsonLines<OverrideRecord>((await nodeFs.readText(join(root, OVERRIDES_FILE))) ?? "");
}

function defectProblem(target: string, defect: StepRecord): StepOutcome {
  const message = `${target} has an open ${defect.kind ?? "unknown"} defect from ${defect.at}; clear it with fx story retry ${target} --reason "<text>"`;
  return { ok: false, problems: [problem("DEFECT_OPEN", message, 1)] };
}

/** Start, red, green and land, resuming from git and state records only (REQ-004/S-7). */
export async function runStory(context: StoryContext, clock: Clock): Promise<StoryRun> {
  const { root, target } = context;
  const steps = await readSteps(root);
  if (hasStep(steps, target, "landed")) return { ok: true, landed: true, entries: [] };
  const defect = openDefect(steps, await readOverrides(root), target);
  if (defect !== undefined) return { ok: false, landed: false, entries: [{ name: "run", outcome: defectProblem(target, defect) }] };
  const entries: RunEntry[] = [];
  const start = await startStory(context, clock);
  entries.push({ name: "start", outcome: start });
  if (!start.ok) return { ok: false, landed: false, entries };
  const plan = planRun(target, (await storyCommits(context)).map((commit) => commit.subject));
  const later: [string, boolean, string, (story: StoryContext, clock: Clock) => Promise<StepOutcome>][] = [
    ["red", plan.red, "red commit found", redStep],
    ["green", plan.green, "green commit found", greenStep],
    ["land", true, "", landStep],
  ];
  for (const [name, needed, reason, step] of later) {
    if (!needed) {
      entries.push({ name, skipped: reason });
      continue;
    }
    const outcome = await step(context, clock);
    entries.push({ name, outcome });
    if (!outcome.ok) return { ok: false, landed: false, entries };
  }
  return { ok: true, landed: false, entries };
}

/** Lines of `fx story status`: the current step and the open defect, if any. */
export async function storyStatus(context: StoryContext): Promise<string[]> {
  const { root, target, names } = context;
  const steps = await readSteps(root);
  if (hasStep(steps, target, "landed")) return [`${target}: landed`];
  let next = "start";
  if (await branchExists(root, names.storyBranch)) {
    const plan = planRun(target, (await storyCommits(context)).map((commit) => commit.subject));
    next = plan.red ? "red" : plan.green ? "green" : "land";
  }
  const lines = [`${target}: next step ${next}`];
  const defect = openDefect(steps, await readOverrides(root), target);
  if (defect !== undefined) {
    lines.push(`open defect: ${defect.kind ?? "unknown"} from ${defect.at}`);
    for (const item of defect.problems ?? []) lines.push(`  ${item.code} ${item.message}`);
  }
  return lines;
}

/** Clears the open defect with a `build` override record (REQ-004/S-7, REQ-003/S-5 format). */
export async function retryStory(context: StoryContext, reason: string, clock: Clock): Promise<StepOutcome> {
  const { root, target, config } = context;
  const trimmed = reason.trim();
  if (trimmed.length < MIN_REASON_LENGTH) {
    return { ok: false, problems: [problem("OVERRIDE_REASON", `the reason must have at least ${String(MIN_REASON_LENGTH)} characters`, 1)] };
  }
  if (openDefect(await readSteps(root), await readOverrides(root), target) === undefined) {
    return { ok: false, problems: [problem("RETRY_NOTHING", `${target} has no open defect`, 1)] };
  }
  const name = (await git(["config", "user.name"], root)).stdout.trim();
  const record: OverrideRecord = { at: clock(), level: config.level, stage: "build", target, by: name === "" ? "unknown" : name, reason: trimmed, previous_result: "fail" };
  await appendRecord(join(root, OVERRIDES_FILE), record);
  return { ok: true, detail: "defect cleared" };
}
