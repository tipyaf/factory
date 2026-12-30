import { appendFile, mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { gateStatus } from "../gate/run.ts";
import { branchExists, git, gitOk } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { isLinkedEntry, workspaceTarget } from "../story/dependency-links.ts";
import { startProblems } from "../story/workspace.ts";
import { entryInside, linkInside, removeInside } from "./inside.ts";
import type { StoryContext } from "./story-context.ts";
import { exists } from "./util.ts";

export type Clock = () => string;

export type StepOutcome = { readonly ok: true; readonly detail: string } | { readonly ok: false; readonly problems: readonly Problem[] };

/** Makes `target`, a path of the worktree, a link to `source`, unless it already is one to it. */
async function linkTo(worktree: string, source: string, target: string): Promise<void> {
  const current = await entryInside(worktree, target);
  if (current.kind === "link" && current.target === source) return;
  if (current.kind === "link") await removeInside(worktree, target);
  await linkInside(worktree, target, source);
}

/** Links the entries of `source` into the worktree's folder `target`; a scope folder becomes a folder holding one link per package. */
async function linkEntries(root: string, worktree: string, source: string, target: string, scoped: boolean): Promise<void> {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (!isLinkedEntry(entry.name)) continue;
    const from = join(source, entry.name);
    const to = `${target}/${entry.name}`;
    if (!scoped && entry.name.startsWith("@") && (await stat(from).then((info) => info.isDirectory(), () => false))) {
      if ((await entryInside(worktree, to)).kind === "link") await removeInside(worktree, to);
      await linkEntries(root, worktree, from, to, true);
      continue;
    }
    const real = await realpath(from).catch(() => null);
    const inWorktree = real === null ? null : workspaceTarget(root, worktree, real);
    await linkTo(worktree, inWorktree ?? from, to);
  }
}

/**
 * Gives the worktree its own `node_modules` folders, linking each installed package of the main checkout and keeping the
 * links out of git. A package folder that is no real folder of the worktree, such as a link, gets none.
 */
export async function linkDependencies(root: string, worktree: string): Promise<void> {
  const realRoot = await realpath(root);
  const folders = [""];
  if (await exists(join(root, "packages"))) {
    for (const name of await readdir(join(root, "packages"))) folders.push(join("packages", name));
  }
  for (const folder of folders) {
    const source = join(root, folder, "node_modules");
    const target = folder === "" ? "node_modules" : `${folder}/node_modules`;
    const held = folder === "" ? await exists(worktree) : (await entryInside(worktree, folder)).kind === "folder";
    if (!held || !(await exists(source))) continue;
    if ((await entryInside(worktree, target)).kind === "link") {
      // A link the branch itself tracks is the project's, not an older worktree's: it stays.
      // A folder that is no worktree of the kernel's (git refuses it) tracks nothing.
      const tracked = await git(["ls-files", "--error-unmatch", "--", target], worktree).then((result) => result.code === 0, () => false);
      if (tracked) continue;
      await removeInside(worktree, target);
    }
    await linkEntries(realRoot, worktree, source, target, false);
  }
  await excludeDependencyFolders(root);
}

/** Keeps `node_modules`, `.vitest` and `.fx` out of git, in the repository's `info/exclude`. */
export async function excludeDependencyFolders(root: string): Promise<void> {
  const exclude = join(await gitOk(["rev-parse", "--git-common-dir"], root).then((dir) => resolve(root, dir)), "info", "exclude");
  const text = await readFile(exclude, "utf8").catch(() => "");
  const missing = ["node_modules", ".vitest", ".fx"].filter((pattern) => !text.split("\n").includes(pattern));
  if (missing.length === 0) return;
  // `git init --template=` makes no `info` folder.
  await mkdir(dirname(exclude), { recursive: true });
  await appendFile(exclude, `${text === "" || text.endsWith("\n") ? "" : "\n"}${missing.join("\n")}\n`);
}

/** Creates or reuses the story's branches and worktree (REQ-004/S-1). */
export async function startStory(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const status = await gateStatus(records, target, root, nodeFs);
  const steps = await readSteps(root);
  const problems = startProblems({ target, specsPassed: (status.specs ?? null) !== null, dependsOn: context.dependsOn, steps });
  if (problems.length > 0) return { ok: false, problems };

  if (!(await branchExists(root, names.integrationBranch))) await gitOk(["branch", names.integrationBranch, config.mainBranch], root);
  const created = !(await branchExists(root, names.storyBranch));
  if (created) await gitOk(["branch", names.storyBranch, names.integrationBranch], root);
  if (!(await exists(names.worktree))) {
    await git(["worktree", "prune"], root);
    await gitOk(["worktree", "add", "--quiet", names.worktree, names.storyBranch], root);
  }
  await linkDependencies(root, names.worktree);
  if (created) await appendStep(root, { at: clock(), level: config.level, target, step: "started" });
  return { ok: true, detail: names.worktree };
}
