import { join } from "node:path";
import { readPlan } from "../spec/architecture.ts";
import { problem } from "../spec/common.ts";
import { readDecisionsPath } from "../spec/project.ts";
import { parseSpecText } from "../spec/read.ts";
import type { SpecFs } from "../spec/fs.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord, RecordedProblem } from "../state/records.ts";
import { checkGateRecord, fingerprintAll } from "./fingerprint.ts";
import { storiesGated } from "./request-specs.ts";

export const STORY_FILE = /^S-[1-9]\d*\.md$/;

export async function storyFiles(fs: SpecFs, requestDir: string): Promise<string[]> {
  return (await fs.list(join(requestDir, "stories"))).filter((name) => STORY_FILE.test(name));
}

export async function requestRules(fs: SpecFs, requestDir: string): Promise<string[]> {
  const read = parseSpecText((await fs.readText(join(requestDir, "request.md"))) ?? "");
  const cited = read.ok ? read.file.frontMatter["rules"] : undefined;
  return Array.isArray(cited) ? cited.filter((item): item is string => typeof item === "string") : [];
}

const ADR_ID = /^ADR-\d+$/;
const PROPOSAL_ID = /^P-\d+$/;

/** What a plan's decisions bring upstream: the proposals of the folder, the rules and the ADR files they cite. */
export async function planUpstream(input: {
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

/** A request's plan, when it has one, needs a passing `architecture` gate that is still valid (REQ-030/S-7). */
export async function planRecordProblems(input: {
  readonly root: string;
  readonly request: string;
  readonly records: readonly GateRecord[];
  readonly fs: SpecFs;
}): Promise<Problem[]> {
  const { root, request, records, fs } = input;
  const latest = records.findLast((record) => record.stage === "architecture" && record.target === request);
  if (latest?.result !== "pass") {
    const message = `architecture.md of ${request} has no passing architecture gate`;
    return [{ ...problem("PLAN_NOT_GATED", message, 1), path: `.factory/requests/${request}/architecture.md` }];
  }
  return checkGateRecord(latest, root, fs);
}

/** A request with a `breakdown.md` needs its passing `breakdown` gate for the plan's, and fingerprints the file (REQ-031/S-6). */
async function breakdownUpstream(input: {
  readonly root: string;
  readonly folder: string;
  readonly request: string;
  readonly records: readonly GateRecord[];
  readonly fs: SpecFs;
}): Promise<{ paths: string[]; problems: Problem[] }> {
  const { root, folder, request, records, fs } = input;
  const path = `${folder}/breakdown.md`;
  if ((await fs.readText(join(root, path))) === undefined) return { paths: [], problems: [] };
  const latest = records.findLast((record) => record.stage === "breakdown" && record.target === request);
  if (latest?.result !== "pass") {
    return { paths: [path], problems: [{ ...problem("BREAKDOWN_NOT_GATED", `breakdown.md of ${request} has no passing breakdown gate`, 1), path }] };
  }
  return { paths: [path], problems: await checkGateRecord(latest, root, fs) };
}

export interface RequestUpstream {
  readonly stories: readonly string[];
  readonly rules: string[];
  /** Files added to the fingerprinted set. */
  readonly extra: string[] | undefined;
  /** Problems found on the request folder itself. */
  readonly problems: Problem[];
}

/** What a request's own gate (`breakdown`, `architecture` or `specs`) reads upstream: its stories, rules and extra files. */
export async function requestUpstream(input: {
  readonly root: string;
  readonly folder: string;
  readonly request: string;
  readonly stage: string;
  readonly planText: string | undefined;
  readonly records: readonly GateRecord[];
  readonly fs: SpecFs;
}): Promise<RequestUpstream> {
  const { root, folder, request, stage, planText, records, fs } = input;
  const names = (await fs.list(join(root, folder, "stories"))).filter((name) => STORY_FILE.test(name));
  const stories = names.map((name) => name.slice(0, -3)).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  if (stage === "breakdown") {
    return { stories: [], rules: await requestRules(fs, join(root, folder)), extra: [`${folder}/breakdown.md`], problems: [] };
  }
  if (stage === "architecture") {
    const upstream = await planUpstream({ root, folder, planText, fs });
    const breakdown = await breakdownUpstream({ root, folder, request, records, fs });
    return { stories: [], rules: [...(await requestRules(fs, join(root, folder))), ...upstream.rules], extra: [...upstream.paths, ...breakdown.paths], problems: breakdown.problems };
  }
  if (stage !== "specs") return { stories, rules: [], extra: undefined, problems: [] };
  const paths = stories.flatMap((id) => Object.keys(records.findLast((record) => record.stage === "specs" && record.target === `${request}/${id}`)?.fingerprints ?? {}));
  const current = await fingerprintAll(root, paths, fs);
  return { stories, rules: await requestRules(fs, join(root, folder)), extra: undefined, problems: storiesGated({ request, stories, records, current }) };
}

export function recorded(item: Problem, path: string): RecordedProblem {
  return { path: item.path ?? path, line: item.line, code: item.code, message: item.message };
}

/** The layer-1 problems a request's gate keeps: `breakdown` is the first stage, so only the problems of `request.md` and `breakdown.md` count. */
export function ownProblems(stage: string | undefined, folder: string, problems: readonly Problem[]): Problem[] {
  const own = new Set([`${folder}/request.md`, `${folder}/breakdown.md`]);
  return problems.filter((item) => stage !== "breakdown" || own.has(item.path ?? ""));
}

/** `ARCHITECTURE_MISSING` or `BREAKDOWN_MISSING` when the file the stage gates is not there. */
export async function missingStageFile(input: {
  readonly root: string;
  readonly folder: string;
  readonly stage: string;
  readonly planText: string | undefined;
  readonly fs: SpecFs;
}): Promise<RecordedProblem[]> {
  const { root, folder, stage, planText, fs } = input;
  if (stage === "architecture" && planText === undefined) return [recorded(problem("ARCHITECTURE_MISSING", "architecture.md not found", 1), `${folder}/architecture.md`)];
  if (stage === "breakdown" && (await fs.readText(join(root, folder, "breakdown.md"))) === undefined) {
    return [recorded(problem("BREAKDOWN_MISSING", "breakdown.md not found", 1), `${folder}/breakdown.md`)];
  }
  return [];
}
