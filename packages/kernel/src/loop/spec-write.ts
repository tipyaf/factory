import { lstat, mkdir, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, relative, sep } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { checkProjectSpecs } from "../spec/check.ts";
import type { SpecFs } from "../spec/fs.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import type { GateRecord, RecordedProblem } from "../state/records.ts";
import { appendStep } from "../state/steps.ts";
import { readAgentSettings, readLoopConfig } from "../story/config.ts";
import { pathsOutsideWritable } from "../story/spec-stage.ts";
import { checklistProblems, protectedChanges, specWritablePaths, specWritePlan, specWritePrompt } from "../story/spec-write.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import { amendSpec } from "./amend.ts";
import { linkDependencies, type Clock } from "./start.ts";
import { noFollowAnySupported, PLATFORM_REFUSAL, stageRequestFolder, type StagedFile } from "./spec-stage.ts";
import { recorded } from "./util.ts";
import { changedFiles } from "./worktree.ts";

export interface SpecWriteOutcome {
  readonly ok: boolean;
  /** The paths copied to the main checkout. */
  readonly written: readonly string[];
  /** How many of them are stories. */
  readonly stories: number;
  readonly problems: readonly Problem[];
}

const UNSAFE = "is not a regular file of the request folder (link, hard link or other)";

function failure(code: string, message: string, path?: string): Problem {
  return path === undefined ? problem(code, message, 1) : { ...problem(code, message, 1), path };
}

async function existingSpecFiles(folder: string): Promise<string[]> {
  const stories = await readdir(join(folder, "stories")).catch(() => []);
  const checklists = (await readdir(join(folder, "checklists")).catch(() => [])).filter((name) => name === "specs.yaml" || /^specs-S-.*\.yaml$/.test(name));
  return [...stories.map((name) => `stories/${name}`), ...checklists.map((name) => `checklists/${name}`)];
}

async function removeWorktree(root: string, worktree: string, branch: string): Promise<void> {
  await git(["worktree", "remove", "--force", worktree], root);
  await rm(worktree, { recursive: true, force: true });
  await git(["worktree", "prune"], root);
  await git(["branch", "-D", branch], root);
}

/** A file system that serves the request folder from the staged files and everything else from the main checkout. */
function stagedFs(root: string, request: string, staged: ReadonlyMap<string, string>): SpecFs {
  const folder = `.factory/requests/${request}`;
  const relativeTo = (path: string): string => relative(root, path).split(sep).join("/");
  const inside = (path: string): boolean => path === folder || path.startsWith(`${folder}/`);
  return {
    readText: async (path) => (inside(relativeTo(path)) ? staged.get(relativeTo(path)) : nodeFs.readText(path)),
    list: async (dir) => {
      const name = relativeTo(dir);
      if (!inside(name)) return nodeFs.list(dir);
      const children = [...staged.keys()].filter((path) => path.startsWith(`${name}/`)).map((path) => path.slice(name.length + 1).split("/")[0] ?? "");
      return [...new Set(children)];
    },
    isDirectory: async (path) => {
      const name = relativeTo(path);
      if (!inside(name)) return nodeFs.isDirectory(path);
      return name === folder || [...staged.keys()].some((key) => key.startsWith(`${name}/`));
    },
  };
}

function isWritable(request: string, path: string): boolean {
  return pathsOutsideWritable([path], specWritablePaths(request)).length === 0;
}

/** Step 6: each staged checklist, then the request's specs, checked against the main checkout's project, rules and components. */
async function invalidFiles(root: string, request: string, files: readonly StagedFile[]): Promise<Problem[]> {
  const folder = `.factory/requests/${request}`;
  const texts = new Map(files.map((file) => [file.path, file.bytes.toString("utf8")]));
  const found: Problem[] = [];
  for (const [path, text] of texts) {
    const name = path.slice(`${folder}/checklists/`.length);
    if (!path.startsWith(`${folder}/checklists/`) || name.includes("/")) continue;
    found.push(...checklistProblems(request, name, text).map((item) => ({ ...item, path })));
  }
  const report = await checkProjectSpecs(root, join(root, folder), stagedFs(root, request, texts));
  found.push(...report.problems);
  if (found.length === 0) return [];
  return [failure("SPEC_WRITE_INVALID", `${String(found.length)} problems in the spec writer's files`), ...found];
}

/** Step 7: the destinations are regular files, in folders that are the request folder's own. */
async function unsafeDestinations(root: string, request: string, paths: readonly string[]): Promise<Problem[]> {
  const base = join(root, ".factory", "requests", request);
  const realBase = await realpath(base).catch(() => base);
  const named = new Set<string>();
  for (const path of paths) {
    const parts = relative(base, join(root, path)).split(sep);
    let current = base;
    let missing = false;
    for (const part of parts.slice(0, -1)) {
      current = join(current, part);
      const info = await lstat(current).catch(() => undefined);
      if (info === undefined) {
        missing = true;
        break;
      }
      const real = await realpath(current).catch(() => "");
      if (!info.isDirectory() || !real.startsWith(`${realBase}${sep}`)) {
        named.add(relative(root, current).split(sep).join("/"));
        missing = true;
        break;
      }
    }
    if (missing) continue;
    const info = await lstat(join(root, path)).catch(() => undefined);
    if (info !== undefined && (!info.isFile() || info.nlink > 1)) named.add(path);
  }
  return [...named].map((name) => failure("SPEC_WRITE_COPY_UNSAFE", `${name} ${UNSAFE}`, name));
}

/** Every temporary file is created before any rename, so a failure while creating them leaves the main checkout as it was. */
async function copyFiles(root: string, files: readonly StagedFile[]): Promise<void> {
  const pending: { temporary: string; destination: string }[] = [];
  try {
    for (const file of files) {
      const destination = join(root, file.path);
      await mkdir(dirname(destination), { recursive: true });
      const temporary = join(dirname(destination), `.${basename(destination)}.${randomUUID()}.tmp`);
      await writeFile(temporary, file.bytes, { flag: "wx" });
      pending.push({ temporary, destination });
    }
  } catch (error) {
    await Promise.all(pending.map((item) => rm(item.temporary, { force: true })));
    throw error;
  }
  for (const item of pending) await rename(item.temporary, item.destination);
}

interface Run {
  readonly written: readonly StagedFile[];
  readonly problems: readonly Problem[];
}

/** Steps 2 to 8 in the worktree: the agent's run, then the checks of its files on the staged bytes, then the copy. */
async function runInWorktree(root: string, request: string, before: string, worktree: string): Promise<Run> {
  const none = (problems: readonly Problem[]): Run => ({ written: [], problems });
  const folder = `.factory/requests/${request}`;
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const config = readLoopConfig(projectText);
  const loaded = await loadPlaybook("spec-writer", readAgentSettings(projectText).settings["spec-writer"]);
  if (!loaded.ok) return none(loaded.problems.map((item) => failure("SPEC_WRITE_FAILED", `${item.code} ${item.message}`)));
  const read = parseSpecText(before);
  const cited = read.ok && Array.isArray(read.file.frontMatter["rules"]) ? (read.file.frontMatter["rules"] as unknown[]).filter((id): id is string => typeof id === "string") : [];
  const rules = await Promise.all(cited.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const writablePaths = specWritablePaths(request);
  const prompt = specWritePrompt({
    request,
    requestPath: `${folder}/request.md`,
    requestText: before,
    components: config.components,
    rules,
    writablePaths,
    templates: await promptTemplates(),
  });
  const run = await runAgent({ root, agent: "spec-writer", playbook: loaded.body, prompt, workdir: worktree, writablePaths, readOnlyPaths: [], target: request, step: "spec_write", attempt: 1, reapProcesses: true, ...loaded.settings });
  if (!run.ok) return none(run.problems.map((item) => failure("SPEC_WRITE_FAILED", `${item.code} ${item.message}`)));
  if (run.exitCode !== 0 || run.status !== "success") {
    return none([failure("SPEC_WRITE_FAILED", `the spec writer ended in error: exit code ${String(run.exitCode)}, status ${run.status}`)]);
  }

  const outside = pathsOutsideWritable(await changedFiles(worktree), writablePaths);
  if (outside.length > 0) return none([failure("SPEC_WRITE_SCOPE", `the spec writer changed ${outside.join(", ")} outside its writable paths`)]);

  const staged = await stageRequestFolder({ worktree, request });
  if (staged.problems.length > 0) return none(staged.problems);
  const files = staged.files.filter((file) => isWritable(request, file.path));

  const requestFile = staged.files.find((file) => file.path === `${folder}/request.md`);
  const parts = protectedChanges(before, requestFile?.bytes.toString("utf8"));
  if (parts.length > 0) return none([failure("SPEC_WRITE_PROTECTED", `the spec writer changed ${parts.join(", ")} of request.md; it may change Stories only`)]);

  const invalid = await invalidFiles(root, request, staged.files);
  if (invalid.length > 0) return none(invalid);

  const now = await nodeFs.readText(join(root, folder, "request.md"));
  if (now === undefined || fingerprintText(now) !== fingerprintText(before)) {
    return none([failure("SPEC_WRITE_REQUEST_CHANGED", `request.md of ${request} changed in the main checkout while the spec writer ran; nothing was copied`, `${folder}/request.md`)]);
  }
  const appeared = specWritePlan({ request, requestText: now, existing: await existingSpecFiles(join(root, folder)) }).problems.filter((item) => item.code === "SPEC_WRITE_EXISTS");
  if (appeared.length > 0) return none(appeared);
  const unsafe = await unsafeDestinations(root, request, files.map((file) => file.path));
  if (unsafe.length > 0) return none(unsafe);

  await copyFiles(root, files);
  return { written: files, problems: [] };
}

/** Steps 1 to 8: the branch and worktree of the run, the run itself, and their removal on every outcome. */
async function runSpecWriter(root: string, request: string, before: string): Promise<Run> {
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const branch = `fx/${request}/specs`;
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, `${request}-specs`);
  try {
    await removeWorktree(root, worktree, branch);
    await gitOk(["worktree", "add", "--quiet", "-b", branch, worktree, config.mainBranch], root);
    await linkDependencies(root, worktree);
    await mkdir(join(worktree, ".factory", "requests", request), { recursive: true });
    await writeFile(join(worktree, ".factory", "requests", request, "request.md"), before);
    return await runInWorktree(root, request, before, worktree);
  } catch (error) {
    return { written: [], problems: [failure("SPEC_WRITE_FAILED", error instanceof Error ? error.message : String(error))] };
  } finally {
    await removeWorktree(root, worktree, branch).catch(() => undefined);
  }
}

/** `fx spec write <REQ-nnn>`: runs the spec writer and copies its files to the main checkout, uncommitted (REQ-028/S-5). */
export async function specWrite(root: string, request: string, clock: Clock): Promise<SpecWriteOutcome> {
  const folder = join(root, ".factory", "requests", request);
  const requestText = await nodeFs.readText(join(folder, "request.md"));
  const plan = specWritePlan({ request, requestText, existing: await existingSpecFiles(folder) });
  if (plan.problems.length > 0 || requestText === undefined) return { ok: false, written: [], stories: 0, problems: plan.problems };

  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  const run: Run = (await noFollowAnySupported())
    ? await runSpecWriter(root, request, requestText)
    : { written: [], problems: [failure("SPEC_WRITE_COPY_UNSAFE", PLATFORM_REFUSAL)] };
  const ok = run.problems.length === 0;
  const files = run.written.map((file) => file.path).sort();
  await appendStep(root, {
    at: clock(),
    level,
    target: request,
    step: "spec_written",
    result: ok ? "pass" : "fail",
    ...(ok ? { files } : { problems: run.problems.map((item) => recorded(item)) }),
  });
  return { ok, written: files, stories: files.filter((path) => path.includes("/stories/")).length, problems: run.problems };
}

export interface SpecWriteGatedOutcome extends SpecWriteOutcome {
  /** The gate records the amendment appended, in order. */
  readonly gates: readonly GateRecord[];
  /** The amendment's problems, then each gate's; empty when the copy failed (the outcome's own `problems` are then S-5's). */
  readonly gateProblems: readonly RecordedProblem[];
  /** True when the gate ran. */
  readonly gated: boolean;
  /** The files the amendment committed (the copied ones and any other change of the request). */
  readonly amendedFiles: readonly string[];
}

export const SPEC_WRITE_REASON = "specs written by the spec writer";

/** `fx spec write <REQ-nnn>`: S-5's run, then the gate and the commit of `fx spec amend` (REQ-028/S-6). */
export async function specWriteGated(root: string, request: string, clock: Clock): Promise<SpecWriteGatedOutcome> {
  const written = await specWrite(root, request, clock);
  if (!written.ok) return { ...written, gates: [], gateProblems: [], gated: false, amendedFiles: [] };
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  const outcome = await amendSpec({ root, target: request, reason: SPEC_WRITE_REASON });
  const gateProblems = [...outcome.problems.map((item) => recorded(item)), ...outcome.gates.flatMap((record) => record.problems)];
  await appendStep(root, {
    at: clock(),
    level,
    target: request,
    step: "spec_gated",
    result: outcome.ok ? "pass" : "fail",
    ...(outcome.ok ? {} : { problems: gateProblems }),
  });
  return { ...written, ok: outcome.ok, gates: outcome.gates, gateProblems, gated: true, amendedFiles: outcome.files, problems: [] };
}
