import { join } from "node:path";
import { readPlan } from "../spec/architecture.ts";
import { checkProjectSpecs } from "../spec/check.ts";
import { problem } from "../spec/common.ts";
import { readDecisionsPath } from "../spec/project.ts";
import { parseSpecText } from "../spec/read.ts";
import type { SpecFs } from "../spec/fs.ts";
import type { Problem } from "../spec/read.ts";
import { checkStorySource } from "../spec/story.ts";
import type { GateRecord, RecordedProblem } from "../state/records.ts";
import { readLoopConfig } from "../story/config.ts";
import { resolveAnchor } from "./anchor.ts";
import { checkChecklistText } from "./checklist.ts";
import { decisionWithoutUnit } from "./decisions.ts";
import { checkGateRecord, fingerprintAll, upstreamSet } from "./fingerprint.ts";
import { storiesGated } from "./request-specs.ts";
import { stagesOf, targetKind, type Stage } from "./required-items.ts";

export interface GateInput {
  /** Directory holding `.factory/`. */
  readonly root: string;
  readonly stage: Stage;
  /** Full story ID or request ID, already validated, for example `REQ-010/S-1` or `REQ-010`. */
  readonly target: string;
  readonly fs: SpecFs;
  /** Every gate record so far, oldest first. */
  readonly records: readonly GateRecord[];
  readonly level: string;
  readonly at: string;
}

export type GateOutcome =
  | { readonly kind: "missing-checklist"; readonly checklist: string }
  | { readonly kind: "done"; readonly record: GateRecord };

/** The latest record of a stage for a target, if any. */
export function latestRecord(records: readonly GateRecord[], stage: Stage, target: string): GateRecord | undefined {
  return records.findLast((record) => record.stage === stage && record.target === target);
}

function recorded(item: Problem, path: string): RecordedProblem {
  return { path: item.path ?? path, line: item.line, code: item.code, message: item.message };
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

/** A request's plan, when it has one, needs a passing `architecture` gate that is still valid (S-7). */
async function planRecordProblems(input: GateInput, folder: string): Promise<Problem[]> {
  const request = input.target.split("/")[0] ?? "";
  const path = `${folder}/architecture.md`;
  const latest = latestRecord(input.records, "architecture", request);
  if (latest?.result !== "pass") {
    return [{ ...problem("PLAN_NOT_GATED", `architecture.md of ${request} has no passing architecture gate`, 1), path }];
  }
  return checkGateRecord(latest, input.root, input.fs);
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

const STORY_FILE = /^S-[1-9]\d*\.md$/;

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

async function storyFiles(fs: SpecFs, requestDir: string): Promise<string[]> {
  return (await fs.list(join(requestDir, "stories"))).filter((name) => STORY_FILE.test(name));
}

async function requestRules(fs: SpecFs, requestDir: string): Promise<string[]> {
  const read = parseSpecText((await fs.readText(join(requestDir, "request.md"))) ?? "");
  const cited = read.ok ? read.file.frontMatter["rules"] : undefined;
  return Array.isArray(cited) ? cited.filter((item): item is string => typeof item === "string") : [];
}

const ADR_ID = /^ADR-\d+$/;
const PROPOSAL_ID = /^P-\d+$/;

/** What a plan's decisions bring upstream: the proposals of the folder, the rules and the ADR files they cite. */
async function planUpstream(input: {
  readonly root: string;
  readonly folder: string;
  readonly planText: string | undefined;
  readonly fs: SpecFs;
}): Promise<{ rules: string[]; paths: string[] }> {
  const { root, folder, planText, fs } = input;
  const cites = (planText === undefined ? [] : readPlan(planText).decisions).flatMap((decision) => decision.cites);
  const projectText = await fs.readText(join(root, ".factory/project.yaml"));
  const decisions = readDecisionsPath(projectText ?? "");
  const decisionFiles = [...(await fs.list(join(root, decisions)))].sort();
  const paths = [`${folder}/architecture.md`];
  for (const name of [...(await fs.list(join(root, folder, "adr")))].sort()) {
    if (/^P-[1-9]\d*\.md$/.test(name)) paths.push(`${folder}/adr/${name}`);
  }
  for (const id of cites.filter((cite) => ADR_ID.test(cite))) {
    for (const name of decisionFiles) if (name.startsWith(`${id}-`) && name.endsWith(".md")) paths.push(`${decisions}/${name}`);
  }
  const rules = cites.filter((cite) => !ADR_ID.test(cite) && !PROPOSAL_ID.test(cite));
  return { rules, paths };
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
  const waiting = isRequest && stage === "architecture" && (await storyFiles(fs, join(root, folder))).length === 0;
  const kept = specs.problems.filter((item) => !(waiting && item.code === "SECTION_MISSING" && item.message === "missing section `Stories`"));
  problems.push(...kept.map((item) => recorded(item, "")));
  const planText = isRequest && stage === "architecture" ? await fs.readText(join(root, folder, "architecture.md")) : undefined;
  if (isRequest && stage === "architecture" && planText === undefined) {
    const path = `${folder}/architecture.md`;
    problems.push(recorded(problem("ARCHITECTURE_MISSING", "architecture.md not found", 1), path));
  }

  const checked = checkChecklistText(checklistText);
  problems.push(...checked.problems.map((item) => recorded(item, checklistPath)));
  const checklist = checked.checklist;
  if (checklist !== undefined && (checklist.stage !== stage || checklist.target !== target)) {
    const message = `the checklist is for ${checklist.stage} ${checklist.target}, not ${stage} ${target}`;
    problems.push(recorded(problem("CHECKLIST_MISMATCH", message, 1), checklistPath));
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
  let rules: string[] = [];
  let extra: string[] = [];
  if (stage === "specs" && (await fs.readText(join(root, folder, "architecture.md"))) !== undefined) {
    problems.push(...(await planRecordProblems(input, folder)).map((item) => recorded(item, `${folder}/architecture.md`)));
    extra = [`${folder}/architecture.md`];
  }
  if (isRequest) {
    const names = await fs.list(join(root, folder, "stories"));
    stories = names.filter((name) => STORY_FILE.test(name)).map((name) => name.slice(0, -3)).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
    if (stage === "architecture") {
      stories = [];
      const upstream = await planUpstream({ root, folder, planText, fs });
      rules = [...(await requestRules(fs, join(root, folder))), ...upstream.rules];
      extra = upstream.paths;
    } else if (stage === "specs") {
      const requestText = (await fs.readText(join(root, folder, "request.md"))) ?? "";
      const read = parseSpecText(requestText);
      const cited = read.ok ? read.file.frontMatter["rules"] : undefined;
      rules = Array.isArray(cited) ? cited.filter((item): item is string => typeof item === "string") : [];
      const paths = stories.flatMap((id) => Object.keys(latestRecord(input.records, "specs", `${request}/${id}`)?.fingerprints ?? {}));
      const current = await fingerprintAll(root, paths, fs);
      problems.push(...storiesGated({ request, stories, records: input.records, current }).map((item) => recorded(item, folder)));
    }
  } else {
    problems.push(...(await earlierStages(input, storyPath)).map((item) => recorded(item, storyPath)));
    const storyText = (await fs.readText(join(root, storyPath))) ?? "";
    const summary = checkStorySource({ fileName: `${story}.md`, requestFolder: request, text: storyText }).summary;
    if (stage === "specs") {
      const found = await decisionProblem(root, storyText, summary, fs);
      if (found !== undefined) problems.push(recorded(found, storyPath));
    }
    stories = [story];
    dependsOn = summary?.dependsOn.map((cited) => cited.id) ?? [];
    rules = summary?.rules.map((cited) => cited.id) ?? [];
  }
  const upstream = upstreamSet({ request, stories, dependsOn, rules, anchors, extra });
  const record: GateRecord = {
    at: input.at,
    level: input.level,
    stage,
    target,
    result: problems.length === 0 ? "pass" : "fail",
    problems,
    fingerprints: await fingerprintAll(root, upstream, fs),
    overridden: false,
  };
  return { kind: "done", record };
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
    status[stage] = valid ? latest : null;
  }
  return status;
}
