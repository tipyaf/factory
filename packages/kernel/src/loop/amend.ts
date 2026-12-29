import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredActor } from "../gate/override.ts";
import { REQUEST_TARGET } from "../gate/required-items.ts";
import { gateStatus } from "../gate/run.ts";
import { projectLevel, recordGate } from "../cli/commands/gate.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { checkProjectSpecs } from "../spec/check.ts";
import type { Problem } from "../spec/read.ts";
import { checkStorySource } from "../spec/story.ts";
import { appendRecord, GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps, STEPS_FILE } from "../state/steps.ts";
import { amendAccepted, amendBranchMerged, type AmendStep, amendedFiles, amendTargets, checkAmendInput, notesOnly, amendSteps, supersededReviews, verifierTargets, type AmendStory } from "../story/amend.ts";
import { readLoopConfig } from "../story/config.ts";
import { readContents, stateSecrets, writeBlob } from "./state-commit.ts";
import { changedFiles } from "./worktree.ts";

export const AMENDMENTS_FILE = ".factory/state/amendments.jsonl";

export interface AmendInput {
  readonly root: string;
  /** Full story ID, for example `REQ-010/S-1`. */
  readonly target: string;
  readonly reason: string;
  /** Request whose integration branch gets the commit; defaults to the target's request. */
  readonly on?: string;
  /** Runs the verifier again where a verdict could be reused. */
  readonly fresh?: boolean;
}

export interface AmendOutcome {
  readonly ok: boolean;
  readonly problems: readonly Problem[];
  readonly gates: readonly GateRecord[];
  readonly files: readonly string[];
  readonly regated: readonly string[];
  /** True when the design dossier was re-gated (REQ-032/S-6). */
  readonly design: boolean;
  /** True when the plan was re-gated (REQ-030/S-6). */
  readonly architecture: boolean;
  /** True when the breakdown was re-gated (REQ-031/S-5). */
  readonly breakdown: boolean;
  /** The targets whose current review got a `review_superseded` record. */
  readonly superseded: readonly string[];
  /** The targets re-gated without the verifier: landed, with a change confined to Notes. */
  readonly verifierSkipped: readonly string[];
}

/** The stories of a request with their `depends_on`, in file order. */
export async function requestStories(root: string, request: string): Promise<AmendStory[]> {
  const folder = join(root, ".factory", "requests", request, "stories");
  const names = (await readdir(folder).catch(() => [])).filter((name) => /^S-[1-9]\d*\.md$/.test(name)).sort((a, b) => Number.parseInt(a.slice(2), 10) - Number.parseInt(b.slice(2), 10));
  const stories: AmendStory[] = [];
  for (const name of names) {
    const text = await readFile(join(folder, name), "utf8");
    const summary = checkStorySource({ fileName: name, requestFolder: request, text }).summary;
    stories.push({ id: name.replace(/\.md$/, ""), dependsOn: summary?.dependsOn.map((cited) => cited.id) ?? [] });
  }
  return stories;
}

async function branchTip(root: string, request: string, mainBranch: string): Promise<string> {
  const existing = await git(["rev-parse", "--verify", "--quiet", `refs/heads/fx/${request}/integration`], root);
  return existing.code === 0 ? existing.stdout.trim() : await gitOk(["rev-parse", mainBranch], root);
}

/** The changed paths whose text equals their text at the destination's tip. */
async function committedPaths(root: string, tip: string, changed: readonly string[]): Promise<string[]> {
  const same: string[] = [];
  for (const path of changed) {
    const there = await git(["show", `${tip}:${path}`], root);
    const here = await nodeFs.readText(join(root, path));
    if (there.code === 0 ? there.stdout === here : here === undefined) same.push(path);
  }
  return same;
}

async function branchState(root: string, request: string, mainBranch: string): Promise<{ exists: boolean; merged: boolean; landed: boolean }> {
  const ref = `refs/heads/fx/${request}/integration`;
  const exists = (await git(["rev-parse", "--verify", "--quiet", ref], root)).code === 0;
  const merged = exists && (await git(["merge-base", "--is-ancestor", ref, mainBranch], root)).code === 0;
  const landed = (await readSteps(root)).some((record) => record.step === "landed" && record.target.startsWith(`${request}/`));
  return { exists, merged, landed };
}

/** Commits the amended files and the state records on the integration branch through a temporary index, leaving the main checkout alone. */
async function commitAmendment(root: string, request: string, target: string, mainBranch: string, contents: ReadonlyMap<string, Buffer | undefined>): Promise<void> {
  const ref = `refs/heads/fx/${request}/integration`;
  const existing = await git(["rev-parse", "--verify", "--quiet", ref], root);
  const parent = await branchTip(root, request, mainBranch);
  const scratch = await mkdtemp(join(tmpdir(), "fx-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    await gitOk(["read-tree", parent], root, env);
    for (const [path, content] of contents) {
      if (content === undefined) {
        await gitOk(["update-index", "--force-remove", "--", path], root, env);
        continue;
      }
      const blob = await writeBlob(root, scratch, content);
      await gitOk(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], root, env);
    }
    const tree = await gitOk(["write-tree"], root, env);
    const commit = await gitOk(["commit-tree", tree, "-p", parent, "-m", `spec(${target}): amend`], root);
    await gitOk(["update-ref", ref, commit, ...(existing.code === 0 ? [parent] : [])], root);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** The gates of a request amendment: the breakdown and the plan when stale, the stale stories, then the request (REQ-030/S-6). */
async function requestSteps(root: string, request: string, stories: readonly AmendStory[]): Promise<AmendStep[]> {
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const status: Record<string, boolean> = {};
  for (const { id } of stories) status[id] = ((await gateStatus(records, `${request}/${id}`, root, nodeFs)).specs ?? null) !== null;
  const exists = (await nodeFs.readText(join(root, ".factory", "requests", request, "architecture.md"))) !== undefined;
  const valid = ((await gateStatus(records, request, root, nodeFs)).architecture ?? null) !== null;
  const dossier = await nodeFs.isDirectory(join(root, ".factory", "requests", request, "dossier"));
  const designValid = ((await gateStatus(records, request, root, nodeFs)).design ?? null) !== null;
  const design = !dossier ? "absent" : designValid ? "valid" : "stale";
  const plan = !exists ? "absent" : valid ? "valid" : "stale";
  const breakdownExists = (await nodeFs.readText(join(root, ".factory", "requests", request, "breakdown.md"))) !== undefined;
  const breakdownValid = ((await gateStatus(records, request, root, nodeFs)).breakdown ?? null) !== null;
  const breakdown = !breakdownExists ? "absent" : breakdownValid ? "valid" : "stale";
  return amendSteps({ request, stories: stories.map(({ id }) => id), status, plan, breakdown, design });
}

/** Runs the gates of an amendment in order, up to the first that stops the rest; problems of no record go to `problems`. */
async function gateSteps(root: string, request: string, steps: readonly AmendStep[], verified: readonly string[], problems: Problem[], fresh: boolean): Promise<GateRecord[]> {
  const gates: GateRecord[] = [];
  let designStopped = false;
  let breakdownStopped = false;
  let planStopped = false;
  for (const { stage, target: item } of steps) {
    const failed = gates.some((gate) => gate.result !== "pass");
    if ((stage === "breakdown" || stage === "architecture") && designStopped) break;
    if (stage === "architecture" && breakdownStopped) break;
    if (stage === "specs" && (planStopped || breakdownStopped || designStopped)) break;
    if (item === request && stage === "specs" && (problems.length > 0 || failed)) break;
    const outcome = await recordGate(root, stage, item, { verify: stage !== "specs" || verified.includes(item), fresh });
    if ("missing" in outcome) {
      problems.push(problem("CHECKLIST_MISSING", `checklist not found: ${outcome.missing}`, 1));
      if (stage === "architecture") planStopped = true;
      if (stage === "breakdown") breakdownStopped = true;
      if (stage === "design") designStopped = true;
    } else if (outcome.stopped !== undefined) {
      problems.push(outcome.stopped);
      break;
    } else {
      gates.push(outcome.record);
      if (stage === "architecture" && outcome.record.result !== "pass") planStopped = true;
      if (stage === "breakdown" && outcome.record.result !== "pass") breakdownStopped = true;
      if (stage === "design" && outcome.record.result !== "pass") designStopped = true;
    }
  }
  return gates;
}

/** `fx spec amend`: re-gates the target and its dependents, commits the amendment on the integration branch and records it (REQ-016/S-3). */
export async function amendSpec(input: AmendInput): Promise<AmendOutcome> {
  const declared = declaredActor(process.env);
  if ("problem" in declared) return { ok: false, problems: [declared.problem], gates: [], files: [], regated: [], design: false, architecture: false, breakdown: false, superseded: [], verifierSkipped: [] };
  const { root, target, reason } = input;
  const [request = "", story = ""] = target.split("/");
  const destination = input.on ?? request;
  const mainBranch = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  if (amendBranchMerged(await branchState(root, destination, mainBranch))) {
    const branch = `fx/${destination}/integration`;
    const refused = problem("AMEND_BRANCH_MERGED", `${branch} is merged and its request landed; name the lot's request with --on <REQ-nnn>`, 1);
    return { ok: false, problems: [refused], gates: [], files: [], regated: [], design: false, architecture: false, breakdown: false, superseded: [], verifierSkipped: [] };
  }
  const changed = await changedFiles(root);
  const tip = await branchTip(root, destination, mainBranch);
  const files = amendedFiles(changed, request, await committedPaths(root, tip, changed));
  const early = checkAmendInput(reason, files);
  if (early.length > 0) return { ok: false, problems: early, gates: [], files, regated: [], design: false, architecture: false, breakdown: false, superseded: [], verifierSkipped: [] };

  const specs = await checkProjectSpecs(root, join(root, ".factory", "requests", request), nodeFs);
  if (specs.problems.length > 0) return { ok: false, problems: specs.problems, gates: [], files, regated: [], design: false, architecture: false, breakdown: false, superseded: [], verifierSkipped: [] };
  const problems: Problem[] = [];
  const stories = await requestStories(root, request);
  const forRequest = REQUEST_TARGET.test(target);
  const steps: AmendStep[] = forRequest
    ? await requestSteps(root, request, stories)
    : amendTargets(stories, story).map((id) => ({ stage: "specs", target: `${request}/${id}` }));
  const targets = steps.filter((step) => step.stage === "specs").map((step) => step.target);
  const landed = (await readSteps(root)).filter((record) => record.step === "landed").map((record) => record.target);
  const notesOnlyChange: Record<string, boolean> = {};
  for (const item of targets.filter((name) => landed.includes(name))) {
    const path = `.factory/requests/${request}/stories/${item.slice(request.length + 1)}.md`;
    const there = await git(["show", `${tip}:${path}`], root);
    const here = await nodeFs.readText(join(root, path));
    notesOnlyChange[item] = here !== undefined && notesOnly(there.code === 0 ? there.stdout : undefined, here);
  }
  const verified = verifierTargets({ targets, landed, notesOnlyChange });
  const verifierSkipped = targets.filter((item) => !verified.includes(item));
  const gates = await gateSteps(root, request, steps, verified, problems, input.fresh ?? false);
  const design = steps.some((step) => step.stage === "design");
  const architecture = steps.some((step) => step.stage === "architecture");
  const breakdown = steps.some((step) => step.stage === "breakdown");
  if (!amendAccepted({ problems, targets: steps, gates })) {
    return { ok: false, problems, gates, files, regated: targets, design, architecture, breakdown, superseded: [], verifierSkipped: [] };
  }

  const by = (await git(["config", "user.name"], root)).stdout.trim();
  const at = new Date().toISOString();
  const recordsPath = join(root, AMENDMENTS_FILE);
  const before = await nodeFs.readText(recordsPath);
  const stepsPath = join(root, STEPS_FILE);
  const stepsBefore = await nodeFs.readText(stepsPath);
  const level = await projectLevel(root);
  await appendRecord(recordsPath, { at, level, target, by: by === "" ? "unknown" : by, actor: declared.actor, reason: reason.trim(), files, regated: targets, ...(design ? { design: true } : {}), ...(architecture ? { architecture: true } : {}), ...(breakdown ? { breakdown: true } : {}), ...(verifierSkipped.length === 0 ? {} : { verifier_skipped: verifierSkipped }) });
  const records = supersededReviews({ steps: await readSteps(root), targets, reason, at, level });
  const restore = async (): Promise<void> => {
    if (before === undefined) await rm(recordsPath, { force: true });
    else await writeFile(recordsPath, before);
    if (stepsBefore === undefined) await rm(stepsPath, { force: true });
    else await writeFile(stepsPath, stepsBefore);
  };
  try {
    for (const record of records) await appendStep(root, record);
    const state = await readdir(join(root, ".factory", "state")).catch(() => []);
    const paths = [...files, ...state.filter((name) => name.endsWith(".jsonl")).map((name) => `.factory/state/${name}`)];
    const contents = await readContents(root, paths);
    const secrets = await stateSecrets(root, await branchTip(root, destination, mainBranch), paths, contents);
    if (secrets.length > 0) {
      await restore();
      return { ok: false, problems: secrets, gates, files, regated: targets, design, architecture, breakdown, superseded: [], verifierSkipped: [] };
    }
    await commitAmendment(root, destination, target, mainBranch, contents);
  } catch (error) {
    await restore();
    throw error;
  }
  return { ok: true, problems, gates, files, regated: targets, design, architecture, breakdown, superseded: records.map((record) => record.target), verifierSkipped };
}

/** `amendSpec` of a request when files are not committed, else its stale gates alone: nothing to amend (REQ-076/S-4). */
export async function amendOrGate(input: AmendInput): Promise<AmendOutcome> {
  const { root, target: request } = input;
  const mainBranch = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  const changed = await changedFiles(root);
  const tip = await branchTip(root, request, mainBranch);
  if (amendedFiles(changed, request, await committedPaths(root, tip, changed)).length > 0) return amendSpec(input);
  const specs = await checkProjectSpecs(root, join(root, ".factory", "requests", request), nodeFs);
  const problems: Problem[] = [...specs.problems];
  const steps = problems.length > 0 ? [] : await requestSteps(root, request, await requestStories(root, request));
  const targets = steps.filter((step) => step.stage === "specs").map((step) => step.target);
  const gates = await gateSteps(root, request, steps, targets, problems, input.fresh ?? false);
  return {
    ok: amendAccepted({ problems, targets: steps, gates }),
    problems,
    gates,
    files: [],
    regated: targets,
    design: steps.some((step) => step.stage === "design"),
    architecture: steps.some((step) => step.stage === "architecture"),
    breakdown: steps.some((step) => step.stage === "breakdown"),
    superseded: [],
    verifierSkipped: [],
  };
}
