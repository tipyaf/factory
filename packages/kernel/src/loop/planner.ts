import { readdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { dossierReadiness } from "../gate/request-files.ts";
import { git, gitOk } from "../git/git.ts";
import { checkBreakdown, readBreakdown } from "../spec/breakdown.ts";
import { problem } from "../spec/common.ts";
import { readProjectComponents } from "../spec/project.ts";
import type { Problem } from "../spec/read.ts";
import { loadAgentSettings } from "./agent-settings.ts";
import { judgeNeed } from "./need-judge.ts";
import { removeInside } from "./inside.ts";
import { readExclude, readKeptExclude, restoreExclude, type ExcludeFile } from "./scope.ts";
import { amendSpec } from "./amend.ts";
import type { GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { GATES_FILE, parseJsonLines } from "../state/records.ts";
import { requestChanged } from "../story/architect.ts";
import { readGateVerify, readLoopConfig } from "../story/config.ts";
import { breakdownChecklistProblems, breakdownPlan, breakdownPrompt, breakdownWritablePaths, PLANNER_POLICY } from "../story/planner.ts";
import { pathsOutsideWritable } from "../story/spec-stage.ts";
import { giveRequest, type GivenRequest } from "./judged-request.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import { linkDependencies } from "./start.ts";
import { copyStaged } from "./spec-copy.ts";
import { noFollowAnySupported, platformRefusal, stageRequestFolder, type StagedFile } from "./spec-stage.ts";
import { recorded } from "./util.ts";
import { changedFiles } from "./worktree.ts";

export interface PlannerOutcome {
  readonly ok: boolean;
  /** The paths copied to the main checkout. */
  readonly written: readonly string[];
  /** The stories the staged breakdown holds. */
  readonly stories: number;
  readonly problems: readonly Problem[];
}

export interface PlannerInput {
  readonly root: string;
  readonly request: string;
  /** False forces the platform answer `false`, for tests. */
  readonly followAny?: boolean;
}

function failure(code: string, message: string, path?: string): Problem {
  return path === undefined ? problem(code, message, 1) : { ...problem(code, message, 1), path };
}

async function existingFiles(folder: string): Promise<string[]> {
  const names = async (sub: string): Promise<string[]> => (await readdir(join(folder, sub)).catch(() => [])).map((name) => (sub === "" ? name : `${sub}/${name}`));
  const top = (await names("")).filter((name) => name === "breakdown.md" || name === "architecture.md");
  const checklists = (await names("checklists")).filter((name) => name === "checklists/breakdown.yaml" || name === "checklists/architecture.yaml");
  return [...top, ...(await names("adr")), ...checklists, ...(await names("stories"))];
}

export async function removeWorktree(root: string, worktree: string, branch: string): Promise<void> {
  await git(["worktree", "unlock", worktree], root);
  await git(["worktree", "remove", "--force", "--force", worktree], root);
  await rm(worktree, { recursive: true, force: true });
  await git(["worktree", "prune"], root);
  await git(["branch", "-D", branch], root);
}

/** The worktree of one agent run on its own branch, made again from `from`, with the installed dependencies. */
export async function freshWorktree(root: string, worktree: string, branch: string, from: string): Promise<void> {
  await removeWorktree(root, worktree, branch);
  await gitOk(["worktree", "add", "--quiet", "-b", branch, worktree, from], root);
  await linkDependencies(root, worktree);
}

/** Undoes what hides a change from `git status`: a commit, the shared exclude file and untracked ignore files; returns the ignore files removed. */
export async function undoHiding(worktree: string, head: string, exclude: ExcludeFile): Promise<string[]> {
  if ((await gitOk(["rev-parse", "HEAD"], worktree)) !== head) await gitOk(["reset", "--soft", head], worktree);
  await restoreExclude(exclude);
  const ignored = (await gitOk(["ls-files", "--others", "--ignored", "--exclude-standard"], worktree)).split("\n");
  const files = ignored.filter((path) => path === ".gitignore" || path.endsWith("/.gitignore"));
  for (const path of files) await removeInside(worktree, path);
  return files;
}

/** Step 6: the staged files are present, the checklist is for this request, and the breakdown passes the checker. */
async function invalidFiles(root: string, request: string, before: string, files: readonly StagedFile[]): Promise<Problem[]> {
  const folder = `.factory/requests/${request}`;
  const texts = new Map(files.map((file) => [file.path, file.bytes.toString("utf8")]));
  const found: Problem[] = [];
  const notWritten: Problem[] = [];
  const checklistPath = `${folder}/checklists/breakdown.yaml`;
  const breakdownPath = `${folder}/breakdown.md`;
  for (const path of [breakdownPath, checklistPath]) {
    if (!texts.has(path)) notWritten.push(failure("BREAKDOWN_WRITE_INVALID", `${path} was not written`, path));
  }
  const checklist = texts.get(checklistPath);
  if (checklist !== undefined) found.push(...breakdownChecklistProblems(request, checklist).map((item) => ({ ...item, path: checklistPath })));
  const breakdown = texts.get(breakdownPath);
  if (breakdown !== undefined) {
    const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
    const componentIds = new Set(readProjectComponents(projectText).ids);
    found.push(...checkBreakdown({ folder: request, text: breakdown, requestText: before, componentIds }).map((item) => ({ ...item, path: breakdownPath })));
  }
  const header = found.length === 0 ? [] : [failure("BREAKDOWN_WRITE_INVALID", `${String(found.length)} problems in the planner's files`)];
  return [...notWritten, ...header, ...found];
}

interface DossierFile {
  readonly path: string;
  readonly text: string;
}

interface Run {
  readonly written: readonly StagedFile[];
  readonly stories: number;
  readonly problems: readonly Problem[];
}

/** Steps 2 to 8 in the worktree: the agent's run, then the checks of its files on the staged bytes, then the copy. */
async function runInWorktree(input: PlannerInput, before: string, given: GivenRequest, dossier: readonly DossierFile[], worktree: string): Promise<Run> {
  const { root, request } = input;
  const none = (problems: readonly Problem[]): Run => ({ written: [], stories: 0, problems });
  const folder = `.factory/requests/${request}`;
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const config = readLoopConfig(projectText);
  const agents = await loadAgentSettings(root, new Date().toISOString());
  if (!agents.ok) return none(agents.problems.map((item) => failure("BREAKDOWN_WRITE_FAILED", `${item.code} ${item.message}`)));
  const loaded = await loadPlaybook("planner", agents.settings["planner"]);
  if (!loaded.ok) return none(loaded.problems.map((item) => failure("BREAKDOWN_WRITE_FAILED", `${item.code} ${item.message}`)));
  const rules = await Promise.all(
    (await nodeFs.list(join(root, ".factory", "rules")))
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map(async (name) => ({ id: name.slice(0, -".md".length), text: (await nodeFs.readText(join(root, ".factory", "rules", name))) ?? "" })),
  );
  const writablePaths = breakdownWritablePaths(request);
  const prompt = breakdownPrompt({
    request,
    requestPath: `${folder}/request.md`,
    requestText: given.prompt,
    components: config.components,
    rules,
    writablePaths,
    templates: await promptTemplates(),
    ...(dossier.length === 0 ? {} : { dossier }),
  });
  const excludeBefore = await readExclude(worktree);
  const headBefore = await gitOk(["rev-parse", "HEAD"], worktree);
  const run = await runAgent({ root, agent: "planner", playbook: loaded.body, prompt, workdir: worktree, writablePaths, readOnlyPaths: [], target: request, step: "breakdown_write", attempt: 1, reapProcesses: true, ...loaded.settings });
  if (!run.ok) return none(run.problems.map((item) => failure("BREAKDOWN_WRITE_FAILED", `${item.code} ${item.message}`)));
  if (run.exitCode !== 0 || run.status !== "success") {
    return none([failure("BREAKDOWN_WRITE_FAILED", `the planner ended in error: exit code ${String(run.exitCode)}, status ${run.status}`)]);
  }

  const requestPath = `${folder}/request.md`;
  const hidden = await undoHiding(worktree, headBefore, excludeBefore);
  const outside = pathsOutsideWritable([...(await changedFiles(worktree)), ...hidden].filter((path) => path !== requestPath), writablePaths);
  if (outside.length > 0) return none([failure("BREAKDOWN_WRITE_SCOPE", `the planner changed ${outside.join(", ")} outside its writable paths`)]);

  const staged = await stageRequestFolder({ worktree, request, policy: PLANNER_POLICY, ...(input.followAny === undefined ? {} : { followAny: input.followAny }) });
  if (staged.problems.length > 0) return none(staged.problems);
  const requestFile = staged.files.find((file) => file.path === requestPath);
  if (requestChanged(given.file, requestFile?.bytes.toString("utf8"))) return none([failure("BREAKDOWN_WRITE_PROTECTED", "the planner changed request.md; it may change none of it")]);

  const invalid = await invalidFiles(root, request, before, staged.files);
  if (invalid.length > 0) return none(invalid);

  const files = staged.files.filter((file) => file.path !== requestPath);
  const copied = await copyStaged({ root, request, files, started: fingerprintText(before), policy: PLANNER_POLICY });
  if (copied.problems.length > 0) return none(copied.problems);
  const breakdown = files.find((file) => file.path === `${folder}/breakdown.md`)?.bytes.toString("utf8") ?? "";
  return { written: files, stories: readBreakdown(breakdown).stories.length, problems: [] };
}

/** Steps 1 to 8: the branch and worktree of the run, the run itself, and their removal on every outcome. */
async function runInSandbox(input: PlannerInput, before: string, dossier: readonly DossierFile[]): Promise<Run> {
  const { root, request } = input;
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const branch = `fx/${request}/planner`;
  const excludeOriginal = await readKeptExclude(root);
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, `${request}-planner`);
  try {
    await freshWorktree(root, worktree, branch, config.mainBranch);
    const given = await giveRequest(root, worktree, request, before);
    return await runInWorktree(input, before, given, dossier, worktree);
  } catch (error) {
    return { written: [], stories: 0, problems: [failure("BREAKDOWN_WRITE_FAILED", error instanceof Error ? error.message : String(error))] };
  } finally {
    await removeWorktree(root, worktree, branch).catch(() => undefined);
    await restoreExclude(excludeOriginal);
  }
}

/** The planner's input once the Need is judged: `requestText` is the `request.md` that was. */
type JudgedInput = PlannerInput & { readonly requestText?: string };

/** `fx spec breakdown <REQ-nnn>`: runs the planner and copies its files to the main checkout, uncommitted (REQ-031/S-4). */
export async function runPlanner(input: JudgedInput): Promise<PlannerOutcome> {
  const { root, request } = input;
  const folder = join(root, ".factory", "requests", request);
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  let run: Run;
  const supported = input.followAny === false ? false : await noFollowAnySupported();
  if (!supported) run = { written: [], stories: 0, problems: [failure("BREAKDOWN_WRITE_COPY_UNSAFE", platformRefusal(PLANNER_POLICY.label))] };
  else {
    const requestText = input.requestText ?? (await nodeFs.readText(join(folder, "request.md")));
    const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
    const found = await dossierReadiness({ root, folder: `.factory/requests/${request}`, request, records, steps: await readSteps(root), fs: nodeFs });
    const plan = breakdownPlan({ request, requestText, existing: await existingFiles(folder), ...(found === undefined ? {} : { dossier: { readiness: found.readiness } }) });
    const files = await Promise.all((found?.present ?? []).map(async (path) => ({ path, text: (await nodeFs.readText(join(root, path))) ?? "" })));
    run = plan.problems.length > 0 || requestText === undefined ? { written: [], stories: 0, problems: plan.problems } : await runInSandbox(input, requestText, files);
  }
  const ok = run.problems.length === 0;
  const files = run.written.map((file) => file.path).sort();
  await appendStep(root, {
    at: new Date().toISOString(),
    level,
    target: request,
    step: "breakdown_written",
    result: ok ? "pass" : "fail",
    ...(ok ? { files } : { problems: run.problems.map((item) => recorded(item)) }),
  });
  return { ok, written: files, stories: run.stories, problems: run.problems };
}

/** Whether the Need is judged first: a planner that would be refused anyway pays no verifier. */
async function needIsJudged({ root, request, followAny }: PlannerInput): Promise<boolean> {
  if (!readGateVerify((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").includes("breakdown")) return false;
  if (followAny === false || !(await noFollowAnySupported())) return false;
  const folder = join(root, ".factory", "requests", request);
  const requestText = await nodeFs.readText(join(folder, "request.md"));
  return breakdownPlan({ request, requestText, existing: await existingFiles(folder) }).problems.length === 0;
}

const PLANNER_REASON = "breakdown written by the planner";

export interface PlannerGatedOutcome extends PlannerOutcome {
  /** The gate records the amendment appended. */
  readonly gates: readonly GateRecord[];
  /** The problems of the amendment and of its gates, as printed. */
  readonly gateProblems: readonly { readonly path: string; readonly line: number; readonly code: string; readonly message: string }[];
  /** True when the gate ran. */
  readonly gated: boolean;
  /** The files the amendment committed. */
  readonly amendedFiles: readonly string[];
  /** A question on the Need waits for an answer (REQ-076/S-5). */
  readonly asked?: boolean;
}

/** `fx spec breakdown <REQ-nnn>`: S-4's run, then the gate and the commit of `fx spec amend` (REQ-031/S-5). */
export async function runPlannerGated(given: PlannerInput, ask = false): Promise<PlannerGatedOutcome> {
  let input: JudgedInput = given;
  if (await needIsJudged(input)) {
    const need = await judgeNeed(input.root, input.request, ask);
    if (need.problems.length > 0) {
      return { ok: false, written: [], stories: 0, problems: need.problems, gates: [], gateProblems: [], gated: false, amendedFiles: [], asked: need.asked };
    }
    if (need.text !== undefined) input = { ...input, requestText: need.text };
  }
  const written = await runPlanner(input);
  if (!written.ok) return { ...written, gates: [], gateProblems: [], gated: false, amendedFiles: [] };
  const { root, request } = input;
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  const outcome = await amendSpec({ root, target: request, reason: PLANNER_REASON });
  const gateProblems = [...outcome.problems.map((item) => recorded(item)), ...outcome.gates.flatMap((record) => record.problems)];
  const refused = outcome.problems.some((item) => item.code === "AMEND_BRANCH_MERGED" || item.code === "AMEND_NOTHING" || item.code === "AMEND_REASON");
  if (!refused) {
    await appendStep(root, {
      at: new Date().toISOString(),
      level,
      target: request,
      step: "breakdown_gated",
      result: outcome.ok ? "pass" : "fail",
      ...(outcome.ok ? {} : { problems: gateProblems }),
    });
  }
  return { ...written, ok: outcome.ok, gates: outcome.gates, gateProblems, gated: true, amendedFiles: outcome.files, problems: [] };
}

/** `fx spec breakdown <REQ-nnn> --ask`: a Need that does not pass becomes a question (REQ-076/S-5). */
export function runPlannerAsking(input: PlannerInput): Promise<PlannerGatedOutcome> {
  return runPlannerGated(input, true);
}
