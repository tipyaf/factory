import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { gateStatus } from "../gate/run.ts";
import { gitOk } from "../git/git.ts";
import { checkDossier } from "../spec/dossier.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { requestChanged } from "../story/architect.ts";
import { readLoopConfig } from "../story/config.ts";
import { designReadiness } from "../story/design.ts";
import { answeredChanged, DESIGNER_POLICY, designerChecklistProblems, designerPlan, designerPrompt, designerWritablePaths } from "../story/designer.ts";
import { pathsOutsideWritable } from "../story/spec-stage.ts";
import { loadAgentSettings } from "./agent-settings.ts";
import { removeWorktree, undoHiding } from "./planner.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import { copyStaged } from "./spec-copy.ts";
import { noFollowAnySupported, platformRefusal, stageRequestFolder, type StagedFile } from "./spec-stage.ts";
import { linkDependencies } from "./start.ts";
import { recorded } from "./util.ts";
import { changedFiles } from "./worktree.ts";

export interface DesignerOutcome {
  readonly ok: boolean;
  /** The paths copied to the main checkout. */
  readonly files: readonly string[];
  readonly problems: readonly Problem[];
}

export interface DesignerInput {
  readonly root: string;
  readonly request: string;
  /** The turn of the session, from 1. */
  readonly turn: number;
  /** False forces the platform answer `false`, for tests. */
  readonly followAny?: boolean;
}

const SPEC_FORMAT = "docs/bootstrap/02-spec-format.md";
/** The files of the request folder the agent starts from, relative to it. */
const DOSSIER_FILES = ["dossier/domain.md", "dossier/decisions.md", "dossier/questions.md", "dossier/answers.md", "checklists/design.yaml"];

function failure(code: string, message: string, path?: string): Problem {
  return path === undefined ? problem(code, message, 1) : { ...problem(code, message, 1), path };
}

async function existingFiles(folder: string): Promise<string[]> {
  const names = async (sub: string): Promise<string[]> => (await readdir(join(folder, sub)).catch(() => [])).map((name) => (sub === "" ? name : `${sub}/${name}`));
  const top = (await names("")).filter((name) => name === "breakdown.md" || name === "architecture.md");
  const checklists = (await names("checklists")).filter((name) => ["checklists/design.yaml", "checklists/breakdown.yaml", "checklists/architecture.yaml"].includes(name));
  return [...top, ...(await names("dossier")), ...(await names("adr")), ...checklists, ...(await names("stories"))];
}

interface Started {
  /** The main checkout's files of the request folder, by name relative to it. */
  readonly texts: ReadonlyMap<string, string>;
  /** The same files as bytes, to put in the worktree unchanged. */
  readonly bytes: ReadonlyMap<string, Buffer>;
  readonly problems: readonly Problem[];
}

/** Reads the dossier files of the main checkout; each must be a regular file with one link in real folders. */
async function readMainFiles(root: string, request: string): Promise<Started> {
  const base = join(root, ".factory", "requests", request);
  const texts = new Map<string, string>();
  const bytes = new Map<string, Buffer>();
  const problems: Problem[] = [];
  let reach = root;
  for (const part of [".factory", "requests", request]) {
    reach = join(reach, part);
    const info = await lstat(reach).catch(() => undefined);
    if (info !== undefined && !info.isDirectory()) {
      const shown = relative(root, reach);
      return { texts, bytes, problems: [failure("DESIGN_WRITE_COPY_UNSAFE", `${shown} is not a real directory`, shown)] };
    }
  }
  for (const name of DOSSIER_FILES) {
    const path = join(base, name);
    const shown = `.factory/requests/${request}/${name}`;
    const info = await lstat(path).catch(() => undefined);
    if (info === undefined) continue;
    const folder = await lstat(dirname(path)).catch(() => undefined);
    if (!info.isFile() || info.nlink !== 1 || folder === undefined || !folder.isDirectory()) {
      problems.push(failure("DESIGN_WRITE_COPY_UNSAFE", `${shown} is not a regular file with one link`, shown));
      continue;
    }
    const content = await readFile(path);
    bytes.set(name, content);
    texts.set(name, content.toString("utf8"));
  }
  return { texts, bytes, problems };
}

/** Step 6: the agent's files are staged, the checklist is for this request, the dossier passes its checker and an answered question is kept. */
async function invalidFiles(root: string, request: string, files: readonly StagedFile[], main: ReadonlyMap<string, string>): Promise<Problem[]> {
  const folder = `.factory/requests/${request}`;
  const texts = new Map(files.map((file) => [file.path.slice(folder.length + 1), file.bytes.toString("utf8")]));
  const found: Problem[] = [];
  const invalid = (path: string, line: number, code: string, message: string): Problem => ({ ...failure("DESIGN_WRITE_INVALID", `${path}:${String(line)} ${code} ${message}`, path), line });
  for (const name of ["dossier/domain.md", "dossier/decisions.md", "dossier/questions.md", "checklists/design.yaml"]) {
    if (!texts.has(name)) found.push(failure("DESIGN_WRITE_INVALID", `${folder}/${name} was not written`, `${folder}/${name}`));
  }
  const checklist = texts.get("checklists/design.yaml");
  if (checklist !== undefined) {
    for (const item of designerChecklistProblems(request, checklist)) found.push(invalid(`${folder}/checklists/design.yaml`, item.line, item.code, item.message));
  }
  const answers = main.get("dossier/answers.md");
  const dossierNames = [...texts.keys()].filter((name) => name.startsWith("dossier/") && name !== "dossier/answers.md").map((name) => name.slice("dossier/".length));
  const dossierTexts: Record<string, string> = {};
  for (const name of ["domain.md", "decisions.md", "questions.md"]) {
    const text = texts.get(`dossier/${name}`);
    if (text !== undefined) dossierTexts[name] = text;
  }
  if (answers !== undefined) {
    dossierNames.push("answers.md");
    dossierTexts["answers.md"] = answers;
  }
  const ruleIds = new Set((await nodeFs.list(join(root, ".factory", "rules"))).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -".md".length)));
  for (const item of checkDossier({ request, names: dossierNames, texts: dossierTexts, ruleIds })) {
    found.push(invalid(`${folder}/${item.path ?? ""}`, item.line, item.code, item.message));
  }
  const questions = texts.get("dossier/questions.md");
  if (questions !== undefined) {
    for (const item of answeredChanged({ answers, before: main.get("dossier/questions.md"), after: questions })) {
      found.push({ ...item, path: `${folder}/dossier/questions.md` });
    }
  }
  return found;
}

interface Run {
  readonly written: readonly StagedFile[];
  readonly problems: readonly Problem[];
}

/** Steps 2 to 8 in the worktree: the agent's run, then the checks of its files on the staged bytes, then the copy. */
async function runInWorktree(input: DesignerInput, before: string, main: ReadonlyMap<string, string>, worktree: string): Promise<Run> {
  const { root, request } = input;
  const none = (problems: readonly Problem[]): Run => ({ written: [], problems });
  const folder = `.factory/requests/${request}`;
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const config = readLoopConfig(projectText);
  const agents = await loadAgentSettings(root, new Date().toISOString());
  if (!agents.ok) return none(agents.problems.map((item) => failure("DESIGN_WRITE_FAILED", `${item.code} ${item.message}`)));
  const loaded = await loadPlaybook("designer", agents.settings["designer"]);
  if (!loaded.ok) return none(loaded.problems.map((item) => failure("DESIGN_WRITE_FAILED", `${item.code} ${item.message}`)));
  const rules = await Promise.all(
    (await nodeFs.list(join(root, ".factory", "rules")))
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map(async (name) => ({ id: name.slice(0, -".md".length), path: `.factory/rules/${name}`, text: (await nodeFs.readText(join(root, ".factory", "rules", name))) ?? "" })),
  );
  const writablePaths = designerWritablePaths(request);
  const answersText = main.get("dossier/answers.md");
  const dossier = ["domain.md", "decisions.md", "questions.md"].flatMap((name) => {
    const text = main.get(`dossier/${name}`);
    return text === undefined ? [] : [{ path: `${folder}/dossier/${name}`, text }];
  });
  const prompt = designerPrompt({
    templates: await promptTemplates(),
    request,
    requestText: before,
    turn: input.turn,
    components: Object.entries(config.components).map(([id, component]) => ({ id, path: component.path })),
    rules,
    specFormatPath: SPEC_FORMAT,
    writablePaths,
    dossier,
    answers: answersText === undefined ? undefined : { path: `${folder}/dossier/answers.md`, text: answersText },
  });
  const excludeFile = join(await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], worktree), "info", "exclude");
  const excludeBefore = await readFile(excludeFile, "utf8").catch(() => null);
  const headBefore = await gitOk(["rev-parse", "HEAD"], worktree);
  const run = await runAgent({
    root,
    agent: "designer",
    playbook: loaded.body,
    prompt,
    workdir: worktree,
    writablePaths,
    readOnlyPaths: [],
    target: request,
    step: "design_write",
    attempt: input.turn,
    reapProcesses: true,
    ...loaded.settings,
  });
  if (!run.ok) return none(run.problems.map((item) => failure("DESIGN_WRITE_FAILED", `${item.code} ${item.message}`)));
  if (run.exitCode !== 0 || run.status !== "success") {
    return none([failure("DESIGN_WRITE_FAILED", `the designer ended in error: exit code ${String(run.exitCode)}, status ${run.status}`)]);
  }

  const requestPath = `${folder}/request.md`;
  const answersPath = `${folder}/dossier/answers.md`;
  const hidden = await undoHiding(worktree, headBefore, excludeFile, excludeBefore);
  const outside = pathsOutsideWritable([...(await changedFiles(worktree)), ...hidden].filter((path) => path !== requestPath && path !== answersPath), writablePaths);
  if (outside.length > 0) return none([failure("DESIGN_WRITE_SCOPE", `the designer changed ${outside.join(", ")} outside its writable paths`)]);

  const staged = await stageRequestFolder({ worktree, request, policy: DESIGNER_POLICY, ...(input.followAny === undefined ? {} : { followAny: input.followAny }) });
  if (staged.problems.length > 0) return none(staged.problems);

  const protectedProblems: Problem[] = [];
  const textOf = (path: string): string | undefined => staged.files.find((file) => file.path === path)?.bytes.toString("utf8");
  if (requestChanged(before, textOf(requestPath))) protectedProblems.push(failure("DESIGN_WRITE_PROTECTED", `the designer changed ${requestPath}; it may change none of it`, requestPath));
  const answersStaged = textOf(answersPath);
  const answersChanged = answersText === undefined ? answersStaged !== undefined : requestChanged(answersText, answersStaged);
  if (answersChanged) protectedProblems.push(failure("DESIGN_WRITE_PROTECTED", `the designer changed ${answersPath}; it may change none of it`, answersPath));
  if (protectedProblems.length > 0) return none(protectedProblems);

  const invalid = await invalidFiles(root, request, staged.files, main);
  if (invalid.length > 0) return none(invalid);

  const files = staged.files.filter((file) => file.path !== requestPath && file.path !== answersPath);
  const copied = await copyStaged({ root, request, files, started: fingerprintText(before), policy: DESIGNER_POLICY });
  if (copied.problems.length > 0) return none(copied.problems);
  return { written: files, problems: [] };
}

/** Steps 1 to 8: the branch and worktree of the run, the run itself, and their removal on every outcome. */
async function runInSandbox(input: DesignerInput, before: string, main: ReadonlyMap<string, string>, bytes: ReadonlyMap<string, Buffer>): Promise<Run> {
  const { root, request } = input;
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const branch = `fx/${request}/designer`;
  const excludeFile = join(await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], root), "info", "exclude");
  const excludeOriginal = await readFile(excludeFile, "utf8").catch(() => null);
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, `${request}-designer`);
  try {
    await removeWorktree(root, worktree, branch);
    await gitOk(["worktree", "add", "--quiet", "-b", branch, worktree, config.mainBranch], root);
    await linkDependencies(root, worktree);
    const target = join(worktree, ".factory", "requests", request);
    await mkdir(target, { recursive: true });
    await writeFile(join(target, "request.md"), before);
    for (const name of DOSSIER_FILES) await rm(join(target, name), { force: true });
    for (const [name, content] of bytes) {
      await mkdir(dirname(join(target, name)), { recursive: true });
      await writeFile(join(target, name), content);
    }
    return await runInWorktree(input, before, main, worktree);
  } catch (error) {
    return { written: [], problems: [failure("DESIGN_WRITE_FAILED", error instanceof Error ? error.message : String(error))] };
  } finally {
    await removeWorktree(root, worktree, branch).catch(() => undefined);
    if (excludeOriginal === null) await rm(excludeFile, { force: true });
    else await writeFile(excludeFile, excludeOriginal);
  }
}

/** Whether the dossier of the request is validated, from the gate and step records (REQ-032/S-4). */
async function validatedDossier(root: string, request: string, present: readonly string[]): Promise<boolean> {
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const gate = (await gateStatus(records, request, root, nodeFs))["design"] ?? null;
  const steps = await readSteps(root);
  return designReadiness({ gate, steps, request, present }).ready;
}

/** One turn of the design session: the designer runs in a worktree and its files are copied to the main checkout, uncommitted (REQ-032/S-5). */
export async function runDesigner(input: DesignerInput): Promise<DesignerOutcome> {
  const { root, request } = input;
  const folder = join(root, ".factory", "requests", request);
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  let run: Run;
  const supported = input.followAny === false ? false : await noFollowAnySupported();
  if (!supported) run = { written: [], problems: [failure("DESIGN_WRITE_COPY_UNSAFE", platformRefusal(DESIGNER_POLICY.label))] };
  else {
    const requestText = await nodeFs.readText(join(folder, "request.md"));
    const existing = await existingFiles(folder);
    const present = existing.filter((name) => name.startsWith("dossier/")).map((name) => `.factory/requests/${request}/${name}`);
    const validated = requestText !== undefined && (await validatedDossier(root, request, present));
    const plan = designerPlan({ request, requestText, existing, validated });
    if (plan.problems.length > 0 || requestText === undefined) run = { written: [], problems: plan.problems };
    else {
      const main = await readMainFiles(root, request);
      run = main.problems.length > 0 ? { written: [], problems: main.problems } : await runInSandbox(input, requestText, main.texts, main.bytes);
    }
  }
  const ok = run.problems.length === 0;
  const files = run.written.map((file) => file.path).sort();
  await appendStep(root, {
    at: new Date().toISOString(),
    level,
    target: request,
    step: "design_written",
    attempt: input.turn,
    result: ok ? "pass" : "fail",
    ...(ok ? { files } : { problems: run.problems.map((item) => recorded(item)) }),
  });
  return { ok, files, problems: run.problems };
}
