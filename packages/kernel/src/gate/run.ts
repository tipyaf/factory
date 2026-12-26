import { join } from "node:path";
import { checkProjectSpecs } from "../spec/check.ts";
import { problem } from "../spec/common.ts";
import { parseSpecText } from "../spec/read.ts";
import type { SpecFs } from "../spec/fs.ts";
import type { Problem } from "../spec/read.ts";
import { checkStorySource, storyKind } from "../spec/story.ts";
import type { GateRecord, RecordedProblem } from "../state/records.ts";
import type { StepRecord } from "../story/steps.ts";
import { readLoopConfig } from "../story/config.ts";
import { resolveAnchor } from "./anchor.ts";
import { checkChecklistText } from "./checklist.ts";
import { decisionWithoutUnit, predictedInTestFolder } from "./decisions.ts";
import { checkGateRecord, fingerprintAll, upstreamSet } from "./fingerprint.ts";
import { dossierRecorded, missingStageFile, ownProblems, planRecordProblems, recorded, requestUpstream, STORY_FILE, requestSecurity, requestProbe, storyFiles, bugDesign } from "./request-files.ts";
import { stagesOf, targetKind } from "./required-items.ts";
import type { Stage } from "./required-items.ts";

export interface GateInput {
  /** Directory holding `.factory/`. */
  readonly root: string;
  readonly stage: Stage;
  /** Full story ID or request ID, already validated, for example `REQ-010/S-1` or `REQ-010`. */
  readonly target: string;
  readonly fs: SpecFs;
  /** Every gate record so far, oldest first. */
  readonly records: readonly GateRecord[];
  /** Every step record so far, oldest first; absent means none. */
  readonly steps?: readonly StepRecord[];
  readonly level: string;
  readonly at: string;
}

export type GateOutcome =
  | { readonly kind: "missing-checklist"; readonly checklist: string }
  | { readonly kind: "done"; readonly record: GateRecord; readonly skip?: import("../story/bug-design.ts").ScreenSkip };

/** The latest record of a stage for a target, if any. */
export function latestRecord(records: readonly GateRecord[], stage: Stage, target: string): GateRecord | undefined {
  return records.findLast((record) => record.stage === stage && record.target === target);
}

async function earlierStages(input: GateInput, storyPath: string): Promise<Problem[]> {
  const problems: Problem[] = [];
  const stages = stagesOf(input.target);
  const position = stages.indexOf(input.stage);
  for (const stage of position < 0 ? [] : stages.slice(0, position)) {
    const latest = latestRecord(input.records, stage, input.target);
    if (latest?.result !== "pass") {
      const message = `stage ${stage} has no passing gate for ${input.target}`;
      problems.push({ ...problem("STAGE_NOT_PASSED", message, 1), path: storyPath });
    } else {
      problems.push(...(await checkGateRecord(latest, input.root, input.fs)));
    }
  }
  return problems;
}


async function decisionProblem(
  root: string,
  storyText: string,
  summary: ReturnType<typeof checkStorySource>["summary"],
  fs: SpecFs,
): Promise<Problem | undefined> {
  const read = parseSpecText(storyText);
  const projectText = await fs.readText(join(root, ".factory/project.yaml"));
  const componentId = summary?.component?.id;
  if (!read.ok || projectText === undefined || componentId === undefined) return undefined;
  const component = readLoopConfig(projectText).components[componentId];
  const predicted = read.file.frontMatter["predicted_files"];
  if (component === undefined || !Array.isArray(predicted)) return undefined;
  return decisionWithoutUnit({
    predictedFiles: predicted.filter((item): item is string => typeof item === "string"),
    componentPath: component.path,
    businessLogic: component.businessLogic,
    levels: summary?.criteria.map((criterion) => criterion.level) ?? [],
  });
}

/** The same file system, where a `stories/` folder lists only its story files (a request target ignores notes there). */
function storiesOnly(fs: SpecFs): SpecFs {
  return {
    ...fs,
    readText: (path) => fs.readText(path),
    isDirectory: (path) => fs.isDirectory(path),
    list: async (dir) => {
      const names = await fs.list(dir);
      return dir.endsWith("/stories") ? names.filter((name) => STORY_FILE.test(name)) : names;
    },
  };
}

/**
 * Runs gate layers 1 and 2 for one stage of one story: spec checks, checklist, anchors, earlier stages.
 * Reads through `fs` and writes nothing; the caller appends the record.
 */
export async function runGate(input: GateInput): Promise<GateOutcome> {
  const { root, stage, target, fs } = input;
  const [request = "", story = ""] = target.split("/");
  const folder = `.factory/requests/${request}`;
  const isRequest = targetKind(target) === "request";
  const checklistPath = isRequest ? `${folder}/checklists/${stage}.yaml` : `${folder}/checklists/${stage}-${story}.yaml`;
  const storyPath = `${folder}/stories/${story}.md`;
  const checklistText = await fs.readText(join(root, checklistPath));
  if (checklistText === undefined) return { kind: "missing-checklist", checklist: checklistPath };

  const problems: RecordedProblem[] = [];
  const specs = await checkProjectSpecs(root, join(root, folder), isRequest ? storiesOnly(fs) : fs);
  const waiting = isRequest && (stage === "architecture" || stage === "breakdown" || stage === "design") && (await storyFiles(fs, join(root, folder))).length === 0;
  const kept = ownProblems(isRequest ? stage : undefined, folder, specs.problems).filter((item) => !(waiting && item.code === "SECTION_MISSING" && item.message === "missing section `Stories`" && (stage !== "breakdown" || item.path === `${folder}/request.md`)));
  problems.push(...kept.map((item) => recorded(item, "")));
  const planText = isRequest && stage === "architecture" ? await fs.readText(join(root, folder, "architecture.md")) : undefined;
  if (isRequest) problems.push(...(await missingStageFile({ root, folder, stage, planText, fs })));
  const checked = checkChecklistText(checklistText);
  problems.push(...checked.problems.map((item) => recorded(item, checklistPath)));
  const checklist = checked.checklist;
  if (checklist !== undefined && (checklist.stage !== stage || checklist.target !== target)) {
    problems.push(recorded(problem("CHECKLIST_MISMATCH", `the checklist is for ${checklist.stage} ${checklist.target}, not ${stage} ${target}`, 1), checklistPath));
  }
  const anchors: string[] = [];
  for (const item of checklist?.items ?? []) {
    if (item.anchor === undefined) continue;
    anchors.push(item.anchor);
    const resolved = await resolveAnchor(root, item.anchor, fs);
    if (!resolved.ok) problems.push(recorded(problem(resolved.code, resolved.message, item.line), checklistPath));
  }


  let stories: readonly string[];
  let dependsOn: string[] = [];
  let rules: string[];
  let extra: string[] = [];
  if (stage === "specs" && (await fs.readText(join(root, folder, "architecture.md"))) !== undefined) {
    problems.push(...(await planRecordProblems({ root, request, records: input.records, fs })).map((item) => recorded(item, `${folder}/architecture.md`)));
    extra = [`${folder}/architecture.md`];
  }
  if (isRequest) {
    const found = await requestUpstream({ root, folder, request, stage, planText, records: input.records, ...(input.steps === undefined ? {} : { steps: input.steps }), fs });
    stories = found.stories;
    rules = found.rules;
    extra = found.extra ?? extra;
    problems.push(...found.problems.map((item) => recorded(item, folder)));
  } else {
    problems.push(...(await earlierStages(input, storyPath)).map((item) => recorded(item, storyPath)));
    const storyText = (await fs.readText(join(root, storyPath))) ?? "";
    const summary = checkStorySource({ fileName: `${story}.md`, requestFolder: request, text: storyText }).summary;
    if (stage === "specs") {
      const found = [await decisionProblem(root, storyText, summary, fs), ...(await testFolderProblems(root, storyText, summary, fs))];
      problems.push(...found.filter((item) => item !== undefined).map((item) => recorded(item, storyPath)));
    }
    stories = [story];
    dependsOn = summary?.dependsOn.map((cited) => cited.id) ?? [];
    rules = summary?.rules.map((cited) => cited.id) ?? [];
  }
  const bug = await bugDesign({ root, folder, request, stage, stories, fs });
  problems.push(...bug.problems);
  const security = isRequest && stage === "specs" ? await requestSecurity(root, request, fs) : undefined;
  problems.push(...(security?.problems ?? []));
  if (isRequest && stage === "specs") problems.push(...(await requestProbe(root, request, fs)));
  const warnings = security?.warnings ?? [];
  const upstream = upstreamSet({ request, stories, dependsOn, rules, anchors, extra });
  const record: GateRecord = {
    at: input.at,
    level: input.level,
    stage,
    target,
    result: problems.length === 0 ? "pass" : "fail",
    problems,
    ...(warnings.length === 0 ? {} : { warnings }),
    fingerprints: await fingerprintAll(root, upstream, fs),
    overridden: false,
  };
  return { kind: "done", record, ...(bug.skip === undefined ? {} : { skip: bug.skip }) };
}

/** For each stage, the latest record of the target when it passed and its upstream files are unchanged. */
export async function gateStatus(
  records: readonly GateRecord[],
  target: string,
  root: string,
  fs: SpecFs,
): Promise<Partial<Record<Stage, GateRecord | null>>> {
  const status: Partial<Record<Stage, GateRecord | null>> = {};
  for (const stage of stagesOf(target)) {
    const latest = latestRecord(records, stage, target);
    const valid = latest?.result === "pass" && (await checkGateRecord(latest, root, fs)).length === 0;
    const dossierStage = stage === "design" || (stage === "breakdown" && (await fs.isDirectory(join(root, `.factory/requests/${target}/dossier`))));
    const complete = valid && (!dossierStage || (await dossierRecorded(latest, target, root, fs)));
    status[stage] = complete ? latest : null;
  }
  return status;
}

/** The predicted support files of a story that sit under its component's test folder, where no developer run can write. */
async function testFolderProblems(
  root: string,
  storyText: string,
  summary: ReturnType<typeof checkStorySource>["summary"],
  fs: SpecFs,
): Promise<Problem[]> {
  const read = parseSpecText(storyText);
  const projectText = await fs.readText(join(root, ".factory/project.yaml"));
  const componentId = summary?.component?.id;
  if (!read.ok || projectText === undefined || componentId === undefined) return [];
  const component = readLoopConfig(projectText).components[componentId];
  const predicted = read.file.frontMatter["predicted_files"];
  if (component === undefined || !Array.isArray(predicted)) return [];
  return predictedInTestFolder({
    predictedFiles: predicted.filter((item): item is string => typeof item === "string"),
    componentPath: component.path,
    kind: storyKind(read.file.frontMatter["kind"]),
  });
}
