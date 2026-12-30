import { runAgent } from "../engine/claude-code.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { needsDiagnosis, readDiagnosis, type Diagnosis } from "../story/diagnosis.ts";
import { diagnosisPrompt } from "../story/prompts.ts";
import { withRestartWays } from "../story/restart.ts";
import type { DefectKind } from "../story/steps.ts";
import { unfinishedRun, usagePause } from "./agent.ts";
import { clearHandoff, takeHandoff } from "./inside.ts";
import { loadPlaybook } from "./red.ts";
import { restoreOutOfScope, takeSnapshot } from "./scope.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { recorded } from "./util.ts";

const DIAGNOSIS_FILE = ".fx/diagnosis.yaml";
const OUTPUT_TAIL = 4000;

/** Runs the verifier on a defect about to be recorded; null when it gave no valid diagnosis (no retry), `paused` when the usage limit refused it. */
async function diagnose(context: StoryContext, clock: Clock, kind: DefectKind, problems: readonly Problem[], checkOutput: string): Promise<Diagnosis | null | { paused: Problem[] }> {
  const { root, target, names } = context;
  const worktree = names.worktree;
  await clearHandoff(worktree, DIAGNOSIS_FILE);
  const verifier = await loadPlaybook("verifier", context.agents["verifier"]);
  if (!verifier.ok) return null;
  const prompt = diagnosisPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, kind, problems, checkOutput });
  const before = await takeSnapshot(worktree);
  const run = await runAgent({ root, agent: "verifier", playbook: verifier.body, prompt, workdir: worktree, writablePaths: [DIAGNOSIS_FILE], readOnlyPaths: [], target, step: "diagnose", attempt: 1, ...verifier.settings });
  await restoreOutOfScope(context, clock, before, [DIAGNOSIS_FILE], "verifier");
  const text = await takeHandoff(worktree, DIAGNOSIS_FILE);
  const paused = await usagePause(context, clock, run);
  if (paused.length > 0) return { paused };
  if (!run.ok || text === undefined || unfinishedRun(run).length > 0) return null;
  return readDiagnosis(text).diagnosis ?? null;
}

/** Appends a `defect` record; with `story_loop.diagnose`, a verifier diagnoses the kinds that call for it first. Returns the problems to report: the usage-limit pause, with no defect, when the verifier was refused. */
export async function appendDefect(context: StoryContext, clock: Clock, kind: DefectKind, problems: readonly Problem[], checkOutput = ""): Promise<Problem[]> {
  let diagnosis = {};
  if (needsDiagnosis(context.config.diagnose, kind)) {
    const diagnosed = await diagnose(context, clock, kind, problems, checkOutput);
    if (diagnosed !== null && "paused" in diagnosed) return diagnosed.paused;
    diagnosis = { diagnosis: diagnosed };
  }
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "defect", kind, problems: problems.map((item) => recorded(item)), ...diagnosis, ...(checkOutput === "" ? {} : { output: checkOutput.slice(-OUTPUT_TAIL) }) });
  return withRestartWays(problems, kind, context.target, context.names.integrationBranch);
}
