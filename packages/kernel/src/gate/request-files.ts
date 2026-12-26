import { join, resolve } from "node:path";
import { readPlan } from "../spec/architecture.ts";
import { problem } from "../spec/common.ts";
import { openQuestions, readDossier } from "../spec/dossier.ts";
import type { Dossier } from "../spec/dossier.ts";
import { readDecisionsPath, readSecurityChecklistPath } from "../spec/project.ts";
import { parseSpecText } from "../spec/read.ts";
import type { SpecFs } from "../spec/fs.ts";
import type { Problem } from "../spec/read.ts";
import { parseJsonLines, type GateRecord, type RecordedProblem } from "../state/records.ts";
import { requestScreen, screenFileProblem, screenRefusal, type ScreenSkip } from "../story/bug-design.ts";
import { readLoopConfig } from "../story/config.ts";
import { designReadiness, designReadinessProblem } from "../story/design.ts";
import type { DesignReadiness } from "../story/design.ts";
import type { StepRecord } from "../story/steps.ts";
import { checkGateRecord, fingerprintAll } from "./fingerprint.ts";
import { probeFileName, probeProblems } from "./probe.ts";
import { storiesGated } from "./request-specs.ts";
import { securityItems } from "./security-items.ts";
import type { SecurityItemsResult } from "./security-items.ts";

export const DOSSIER_FILES = ["domain.md", "decisions.md", "questions.md", "answers.md"] as const;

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

/** The dossier files that exist and whether the dossier is gated and validated; undefined when the request has no `dossier` folder (REQ-032/S-7). */
export async function dossierReadiness(input: {
  readonly root: string;
  readonly folder: string;
  readonly request: string;
  readonly records: readonly GateRecord[];
  readonly steps: readonly StepRecord[];
  readonly fs: SpecFs;
}): Promise<{ readonly present: string[]; readonly readiness: DesignReadiness } | undefined> {
  const { root, folder, request, records, steps, fs } = input;
  const dir = `${folder}/dossier`;
  if (!(await fs.isDirectory(join(root, dir)))) return undefined;
  const listed = await fs.list(join(root, dir));
  const present = DOSSIER_FILES.filter((name) => listed.includes(name)).map((name) => `${dir}/${name}`);
  const latest = records.findLast((record) => record.stage === "design" && record.target === request);
  const gate = latest?.result === "pass" && (await checkGateRecord(latest, root, fs)).length === 0 ? latest : null;
  return { present, readiness: designReadiness({ gate, steps, request, present }) };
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
  readonly steps?: readonly StepRecord[];
  readonly fs: SpecFs;
}): Promise<RequestUpstream> {
  const { root, folder, request, stage, planText, records, fs } = input;
  const names = (await fs.list(join(root, folder, "stories"))).filter((name) => STORY_FILE.test(name));
  const stories = names.map((name) => name.slice(0, -3)).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
  if (stage === "design") {
    const dossier = await readDossierFiles(root, folder, fs);
    const cited = [...dossier.decisions.flatMap((item) => item.cites), ...dossier.questions.flatMap((item) => item.rules)];
    const extra = DOSSIER_FILES.map((name) => `${folder}/dossier/${name}`);
    return { stories: [], rules: [...(await requestRules(fs, join(root, folder))), ...cited], extra, problems: [] };
  }
  if (stage === "breakdown") {
    const dossier = await dossierReadiness({ root, folder, request, records, steps: input.steps ?? [], fs });
    const refusal = dossier === undefined ? null : designReadinessProblem(request, dossier.readiness);
    return { stories: [], rules: await requestRules(fs, join(root, folder)), extra: [`${folder}/breakdown.md`, ...(dossier?.present ?? [])], problems: refusal === null ? [] : [refusal] };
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

/** The layer-1 problems a request's gate keeps: `design` and `breakdown` are the first stages, so only the problems of their own files count; the dossier's belong to `design` alone. */
export function ownProblems(stage: string | undefined, folder: string, problems: readonly Problem[]): Problem[] {
  const inDossier = (item: Problem): boolean => (item.path ?? "").startsWith(`${folder}/dossier/`);
  if (stage === "design") return problems.filter((item) => item.path === `${folder}/request.md` || inDossier(item));
  const own = new Set([`${folder}/request.md`, `${folder}/breakdown.md`]);
  return problems.filter((item) => !inDossier(item) && (stage !== "breakdown" || own.has(item.path ?? "")));
}

/** The well-formed entries of the dossier files of the request folder. */
async function readDossierFiles(root: string, folder: string, fs: SpecFs): Promise<Dossier> {
  const read = (name: string): Promise<string | undefined> => fs.readText(join(root, folder, "dossier", name));
  return readDossier({ domain: await read("domain.md"), decisions: await read("decisions.md"), questions: await read("questions.md"), answers: await read("answers.md") });
}

/** The missing dossier folder and the open questions of a request's design (gate layer 2). */
async function designProblems(root: string, folder: string, fs: SpecFs): Promise<RecordedProblem[]> {
  const path = `${folder}/dossier`;
  if (!(await fs.isDirectory(join(root, path)))) return [recorded(problem("DESIGN_MISSING", "dossier/ not found", 1), path)];
  const open = openQuestions(await readDossierFiles(root, folder, fs));
  const file = `${path}/questions.md`;
  return [
    ...open.blocking.map((item) => recorded(problem("DESIGN_QUESTION_OPEN", `${item.id} is blocking and has no answer`, item.line), file)),
    ...open.untraced.map((item) => recorded(problem("DESIGN_QUESTION_UNTRACED", `${item.id} is not blocking, has no answer and no decision names it in a Question field`, item.line), file)),
  ];
}

/** False when a dossier file exists that the design record did not fingerprint. */
export async function dossierRecorded(record: { readonly fingerprints: Readonly<Record<string, string>> }, request: string, root: string, fs: SpecFs): Promise<boolean> {
  const folder = `.factory/requests/${request}/dossier`;
  const listed = await fs.list(join(root, folder));
  return DOSSIER_FILES.every((name) => !listed.includes(name) || Object.hasOwn(record.fingerprints, `${folder}/${name}`));
}

/** `ARCHITECTURE_MISSING` or `BREAKDOWN_MISSING` when the file the stage gates is not there, and the design's own problems. */
export async function missingStageFile(input: {
  readonly root: string;
  readonly folder: string;
  readonly stage: string;
  readonly planText: string | undefined;
  readonly fs: SpecFs;
}): Promise<RecordedProblem[]> {
  const { root, folder, stage, planText, fs } = input;
  if (stage === "design") return designProblems(root, folder, fs);
  if (stage === "architecture" && planText === undefined) return [recorded(problem("ARCHITECTURE_MISSING", "architecture.md not found", 1), `${folder}/architecture.md`)];
  if (stage === "breakdown" && (await fs.readText(join(root, folder, "breakdown.md"))) === undefined) {
    return [recorded(problem("BREAKDOWN_MISSING", "breakdown.md not found", 1), `${folder}/breakdown.md`)];
  }
  return [];
}

/** The text of a file; `undefined` when it is absent or cannot be read, which the security check reports. */
async function readable(fs: SpecFs, path: string): Promise<string | undefined> {
  try {
    return await fs.readText(path);
  } catch {
    return undefined;
  }
}

export async function requestSecurity(root: string, request: string, fs: SpecFs): Promise<SecurityItemsResult> {
  const folder = join(root, ".factory/requests", request);
  const checklistPath = readSecurityChecklistPath((await readable(fs, join(root, ".factory/project.yaml"))) ?? "");
  return securityItems({
    request,
    requestText: (await readable(fs, join(folder, "request.md"))) ?? "",
    stories: (await storyFiles(fs, folder)).length,
    planText: await readable(fs, join(root, ".factory/plan.yaml")),
    checklistPath,
    checklistText: checklistPath === undefined ? undefined : await readable(fs, resolve(root, checklistPath)),
  });
}

export async function requestProbe(root: string, request: string, fs: SpecFs): Promise<RecordedProblem[]> {
  const folder = join(root, ".factory/requests", request);
  const requestText = (await readable(fs, join(folder, "request.md"))) ?? "";
  const name = probeFileName(requestText);
  const path = name === undefined ? undefined : join(folder, name);
  const probeText = path === undefined ? undefined : await readable(fs, path);
  const probeIsLink = path !== undefined && (await fs.isLink?.(path)) === true;
  return probeProblems({ request, requestText, probeText, probeIsLink });
}

function textItems(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

async function frontMatter(fs: SpecFs, path: string): Promise<Readonly<Record<string, unknown>>> {
  const read = parseSpecText((await fs.readText(path)) ?? "");
  return read.ok ? read.file.frontMatter : {};
}

/** The screen rules of a bug without a dossier: the breakdown gate's decision, or the specs gate's predicted screen files. */
export async function bugDesign(input: {
  readonly root: string;
  readonly folder: string;
  readonly request: string;
  readonly stage: string;
  readonly stories: readonly string[];
  readonly fs: SpecFs;
}): Promise<{ readonly problems: RecordedProblem[]; readonly skip?: ScreenSkip }> {
  const { root, folder, request, stage, stories, fs } = input;
  const none = { problems: [] };
  if (stage !== "breakdown" && stage !== "specs") return none;
  const front = await frontMatter(fs, join(root, folder, "request.md"));
  if (front["type"] !== "bug" || (await fs.isDirectory(join(root, folder, "dossier")))) return none;
  const declared = readLoopConfig((await fs.readText(join(root, ".factory/project.yaml"))) ?? "").components;
  if (stage === "specs") {
    const problems: RecordedProblem[] = [];
    for (const story of stories) {
      const path = `${folder}/stories/${story}.md`;
      const predictedFiles = textItems((await frontMatter(fs, join(root, path)))["predicted_files"]);
      const found = screenFileProblem({ request, story, predictedFiles, declared });
      if (found !== undefined) problems.push(recorded(found, path));
    }
    return { problems };
  }
  const questions = parseJsonLines<Record<string, unknown>>((await fs.readText(join(root, ".factory/state/questions.jsonl"))) ?? "");
  const decision = requestScreen({ request, front, dossier: false, declared, questions });
  if (decision === undefined) return none;
  if (decision.decision === "skip") return { problems: [], skip: { source: decision.source, reason: decision.reason } };
  const refusal = screenRefusal(request, decision);
  return { problems: refusal === undefined ? [] : [recorded(refusal, `${folder}/request.md`)] };
}
