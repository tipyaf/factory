import { rm } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { readDiagnosis, type Diagnosis } from "../story/diagnosis.ts";
import { diagnosisPrompt } from "../story/prompts.ts";
import type { DefectKind } from "../story/steps.ts";
import { loadPlaybook } from "./red.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { recorded } from "./util.ts";

const DIAGNOSIS_FILE = ".fx/diagnosis.yaml";
const DIAGNOSED: readonly DefectKind[] = ["red_failed", "stuck", "ruling_failed", "review_red_failed"];

/** Runs the verifier on a defect about to be recorded; null when it gave no valid diagnosis (no retry). */
async function diagnose(context: StoryContext, kind: DefectKind, problems: readonly Problem[], checkOutput: string): Promise<Diagnosis | null> {
  const { root, target, names } = context;
  const worktree = names.worktree;
  const file = join(worktree, DIAGNOSIS_FILE);
  await rm(file, { force: true });
  const verifier = await loadPlaybook("verifier", context.agents["verifier"]);
  if (!verifier.ok) return null;
  const prompt = diagnosisPrompt({ target, storyPath: context.storyPath, storyText: context.storyText, kind, problems, checkOutput });
  const run = await runAgent({ root, agent: "verifier", playbook: verifier.body, prompt, workdir: worktree, writablePaths: [DIAGNOSIS_FILE], readOnlyPaths: [], target, step: "diagnose", attempt: 1, ...verifier.settings });
  const text = await nodeFs.readText(file);
  await rm(file, { force: true });
  if (!run.ok || text === undefined) return null;
  return readDiagnosis(text).diagnosis ?? null;
}

/** Appends a `defect` record; with `story_loop.diagnose`, a verifier diagnoses the kinds that call for it first. */
export async function appendDefect(context: StoryContext, clock: Clock, kind: DefectKind, problems: readonly Problem[], checkOutput = ""): Promise<void> {
  const diagnosed = context.config.diagnose === true && DIAGNOSED.includes(kind);
  const diagnosis = diagnosed ? { diagnosis: await diagnose(context, kind, problems, checkOutput) } : {};
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "defect", kind, problems: problems.map((item) => recorded(item)), ...diagnosis });
}
