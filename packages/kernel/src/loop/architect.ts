import { readdir, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { gateStatus } from "../gate/run.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { checkArchitecture, checkPlanAgainstBreakdown } from "../spec/architecture.ts";
import { readComponentPathMap, readDecisionsPath } from "../spec/project.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord, RecordedProblem } from "../state/records.ts";
import { GATES_FILE, parseJsonLines } from "../state/records.ts";
import { appendStep } from "../state/steps.ts";
import { architectChecklistProblems, architectPlan, architectPrompt, architectWritablePaths, requestChanged } from "../story/architect.ts";
import { readLoopConfig } from "../story/config.ts";
import { ARCHITECT_POLICY, pathsOutsideWritable } from "../story/spec-stage.ts";
import { loadAgentSettings } from "./agent-settings.ts";
import { givenRequest, type GivenRequest } from "./judged-request.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { amendSpec } from "./amend.ts";
import { writeInside } from "./inside.ts";
import { loadPlaybook } from "./red.ts";
import { linkDependencies } from "./start.ts";
import { copyStaged } from "./spec-copy.ts";
import { noFollowAnySupported, platformRefusal, stageRequestFolder, type StagedFile } from "./spec-stage.ts";
import { recorded } from "./util.ts";
import { changedFiles } from "./worktree.ts";

export interface ArchitectOutcome {
  readonly ok: boolean;
  /** The paths copied to the main checkout. */
  readonly written: readonly string[];
  /** How many of them are ADR proposals. */
  readonly proposals: number;
  readonly problems: readonly Problem[];
}

export interface ArchitectInput {
  readonly root: string;
  readonly request: string;
  /** False forces the platform answer `false`, for tests. */
  readonly followAny?: boolean;
}

function failure(code: string, message: string, path?: string): Problem {
  return path === undefined ? problem(code, message, 1) : { ...problem(code, message, 1), path };
}

async function existingPlanFiles(folder: string): Promise<string[]> {
  const stories = await readdir(join(folder, "stories")).catch(() => []);
  const proposals = await readdir(join(folder, "adr")).catch(() => []);
  const checklists = (await readdir(join(folder, "checklists")).catch(() => [])).filter((name) => name === "architecture.yaml");
  const plan = (await nodeFs.readText(join(folder, "architecture.md"))) === undefined ? [] : ["architecture.md"];
  return [...plan, ...proposals.map((name) => `adr/${name}`), ...checklists.map((name) => `checklists/${name}`), ...stories.map((name) => `stories/${name}`)];
}

async function removeWorktree(root: string, worktree: string, branch: string): Promise<void> {
  await git(["worktree", "unlock", worktree], root);
  await git(["worktree", "remove", "--force", "--force", worktree], root);
  await rm(worktree, { recursive: true, force: true });
  await git(["worktree", "prune"], root);
  await git(["branch", "-D", branch], root);
}

/** Step 6: the staged files are present, the checklist is for this request, and the plan and proposals pass the checker. */
async function invalidFiles(root: string, request: string, files: readonly StagedFile[], breakdownText: string | undefined): Promise<Problem[]> {
  const folder = `.factory/requests/${request}`;
  const texts = new Map(files.map((file) => [file.path, file.bytes.toString("utf8")]));
  const found: Problem[] = [];
  const notWritten: Problem[] = [];
  const checklistPath = `${folder}/checklists/architecture.yaml`;
  const planPath = `${folder}/architecture.md`;
  for (const path of [planPath, checklistPath]) {
    if (!texts.has(path)) notWritten.push(failure("ARCH_WRITE_INVALID", `${path} was not written`, path));
  }
  const checklist = texts.get(checklistPath);
  if (checklist !== undefined) found.push(...architectChecklistProblems(request, checklist).map((item) => ({ ...item, path: checklistPath })));
  const plan = texts.get(planPath);
  if (plan !== undefined) {
    const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
    const rulesDir = join(root, ".factory", "rules");
    const ruleIds = new Set((await nodeFs.list(rulesDir)).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -".md".length)));
    const adrIds = new Set<string>();
    for (const name of await nodeFs.list(join(root, readDecisionsPath(projectText)))) {
      const id = /^(ADR-\d{4})/.exec(name)?.[1];
      if (id !== undefined && name.endsWith(".md")) adrIds.add(id);
    }
    const proposals = [...texts].filter(([path]) => path.startsWith(`${folder}/adr/`)).map(([path, text]) => ({ fileName: path.slice(`${folder}/adr/`.length), text }));
    const checked = checkArchitecture({ folder: request, planText: plan, proposals, ruleIds, componentPaths: readComponentPathMap(projectText), adrIds });
    found.push(...checked.map((item) => ({ ...item, path: `${folder}/${item.path ?? ""}` })));
    if (breakdownText !== undefined) found.push(...checkPlanAgainstBreakdown(plan, breakdownText).map((item) => ({ ...item, path: `${folder}/${item.path ?? ""}` })));
  }
  const header = found.length === 0 ? [] : [failure("ARCH_WRITE_INVALID", `${String(found.length)} problems in the architect's files`)];
  return [...notWritten, ...header, ...found];
}

interface Run {
  readonly written: readonly StagedFile[];
  readonly problems: readonly Problem[];
}

/** Steps 2 to 8 in the worktree: the agent's run, then the checks of its files on the staged bytes, then the copy. */
async function runInWorktree(input: ArchitectInput, before: string, given: GivenRequest, breakdownText: string | undefined, worktree: string): Promise<Run> {
  const { root, request } = input;
  const none = (problems: readonly Problem[]): Run => ({ written: [], problems });
  const folder = `.factory/requests/${request}`;
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const config = readLoopConfig(projectText);
  const agents = await loadAgentSettings(root, new Date().toISOString());
  if (!agents.ok) return none(agents.problems.map((item) => failure("ARCH_WRITE_FAILED", `${item.code} ${item.message}`)));
  const loaded = await loadPlaybook("architect", agents.settings["architect"]);
  if (!loaded.ok) return none(loaded.problems.map((item) => failure("ARCH_WRITE_FAILED", `${item.code} ${item.message}`)));
  const rules = await Promise.all(
    (await nodeFs.list(join(root, ".factory", "rules")))
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map(async (name) => ({ id: name.slice(0, -".md".length), text: (await nodeFs.readText(join(root, ".factory", "rules", name))) ?? "" })),
  );
  const adrs = (await nodeFs.list(join(root, readDecisionsPath(projectText)))).filter((name) => name.endsWith(".md")).sort();
  const writablePaths = architectWritablePaths(request);
  const prompt = architectPrompt({
    request,
    requestPath: `${folder}/request.md`,
    requestText: given.prompt,
    components: config.components,
    rules,
    adrs,
    writablePaths,
    ...(breakdownText === undefined ? {} : { breakdownText }),
    templates: await promptTemplates(),
  });
  const run = await runAgent({ root, agent: "architect", playbook: loaded.body, prompt, workdir: worktree, writablePaths, readOnlyPaths: [], target: request, step: "architect_write", attempt: 1, reapProcesses: true, ...loaded.settings });
  if (!run.ok) return none(run.problems.map((item) => failure("ARCH_WRITE_FAILED", `${item.code} ${item.message}`)));
  if (run.exitCode !== 0 || run.status !== "success") {
    return none([failure("ARCH_WRITE_FAILED", `the architect ended in error: exit code ${String(run.exitCode)}, status ${run.status}`)]);
  }

  const requestPath = `${folder}/request.md`;
  const outside = pathsOutsideWritable((await changedFiles(worktree)).filter((path) => path !== requestPath), writablePaths);
  if (outside.length > 0) return none([failure("ARCH_WRITE_SCOPE", `the architect changed ${outside.join(", ")} outside its writable paths`)]);

  const staged = await stageRequestFolder({ worktree, request, policy: ARCHITECT_POLICY, ...(input.followAny === undefined ? {} : { followAny: input.followAny }) });
  if (staged.problems.length > 0) return none(staged.problems);
  const requestFile = staged.files.find((file) => file.path === requestPath);
  if (requestChanged(given.file, requestFile?.bytes.toString("utf8"))) return none([failure("ARCH_WRITE_PROTECTED", "the architect changed request.md; it may change none of it")]);

  const invalid = await invalidFiles(root, request, staged.files, breakdownText);
  if (invalid.length > 0) return none(invalid);

  const files = staged.files.filter((file) => file.path !== requestPath);
  const copied = await copyStaged({ root, request, files, started: fingerprintText(before), policy: ARCHITECT_POLICY });
  if (copied.problems.length > 0) return none(copied.problems);
  return { written: files, problems: [] };
}

/** Steps 1 to 8: the branch and worktree of the run, the run itself, and their removal on every outcome. */
async function runInSandbox(input: ArchitectInput, before: string, breakdownText: string | undefined): Promise<Run> {
  const { root, request } = input;
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const branch = `fx/${request}/architect`;
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, `${request}-architect`);
  try {
    await removeWorktree(root, worktree, branch);
    await gitOk(["worktree", "add", "--quiet", "-b", branch, worktree, config.mainBranch], root);
    await linkDependencies(root, worktree);
    const given = await givenRequest(root, request, before);
    await writeInside(worktree, `.factory/requests/${request}/request.md`, given.file);
    return await runInWorktree(input, before, given, breakdownText, worktree);
  } catch (error) {
    return { written: [], problems: [failure("ARCH_WRITE_FAILED", error instanceof Error ? error.message : String(error))] };
  } finally {
    await removeWorktree(root, worktree, branch).catch(() => undefined);
  }
}

/** `fx spec architect <REQ-nnn>`: runs the architect and copies its files to the main checkout, uncommitted (REQ-030/S-5). */
export async function runArchitect(input: ArchitectInput): Promise<ArchitectOutcome> {
  const { root, request } = input;
  const folder = join(root, ".factory", "requests", request);
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  let run: Run;
  const supported = input.followAny === false ? false : await noFollowAnySupported();
  if (!supported) run = { written: [], problems: [failure("ARCH_WRITE_COPY_UNSAFE", platformRefusal(ARCHITECT_POLICY.label))] };
  else {
    const requestText = await nodeFs.readText(join(folder, "request.md"));
    const breakdownText = await nodeFs.readText(join(folder, "breakdown.md"));
    let breakdown: { text: string; gated: boolean } | undefined;
    if (breakdownText !== undefined) {
      const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
      breakdown = { text: breakdownText, gated: ((await gateStatus(records, request, root, nodeFs)).breakdown ?? null) !== null };
    }
    const plan = architectPlan({ request, requestText, existing: await existingPlanFiles(folder), ...(breakdown === undefined ? {} : { breakdown }) });
    run = plan.problems.length > 0 || requestText === undefined ? { written: [], problems: plan.problems } : await runInSandbox(input, requestText, breakdownText);
  }
  const ok = run.problems.length === 0;
  const files = run.written.map((file) => file.path).sort();
  await appendStep(root, {
    at: new Date().toISOString(),
    level,
    target: request,
    step: "architect_written",
    result: ok ? "pass" : "fail",
    ...(ok ? { files } : { problems: run.problems.map((item) => recorded(item)) }),
  });
  return { ok, written: files, proposals: files.filter((path) => path.includes("/adr/")).length, problems: run.problems };
}

export const ARCHITECT_REASON = "plan written by the architect";

export interface ArchitectGatedOutcome extends ArchitectOutcome {
  /** The gate records the amendment appended, in order. */
  readonly gates: readonly GateRecord[];
  /** The amendment's problems, then each gate's; empty when the run failed. */
  readonly gateProblems: readonly RecordedProblem[];
  /** True when the gate ran. */
  readonly gated: boolean;
  /** The files the amendment committed. */
  readonly amendedFiles: readonly string[];
}

/** `fx spec architect <REQ-nnn>`: S-5's run, then the gate and the commit of `fx spec amend` (REQ-030/S-6). */
export async function runArchitectGated(input: ArchitectInput): Promise<ArchitectGatedOutcome> {
  const written = await runArchitect(input);
  if (!written.ok) return { ...written, gates: [], gateProblems: [], gated: false, amendedFiles: [] };
  const { root, request } = input;
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  const outcome = await amendSpec({ root, target: request, reason: ARCHITECT_REASON });
  const gateProblems = [...outcome.problems.map((item) => recorded(item)), ...outcome.gates.flatMap((record) => record.problems)];
  await appendStep(root, {
    at: new Date().toISOString(),
    level,
    target: request,
    step: "architect_gated",
    result: outcome.ok ? "pass" : "fail",
    ...(outcome.ok ? {} : { problems: gateProblems }),
  });
  return { ...written, ok: outcome.ok, gates: outcome.gates, gateProblems, gated: true, amendedFiles: outcome.files, problems: [] };
}
