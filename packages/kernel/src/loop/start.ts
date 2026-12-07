import { appendFile, readdir, readFile, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { gateStatus } from "../gate/run.ts";
import { branchExists, git, gitOk } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { startProblems } from "../story/workspace.ts";
import type { StoryContext } from "./story-context.ts";

export type StepOutcome = { readonly ok: true; readonly detail: string } | { readonly ok: false; readonly problems: readonly Problem[] };

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/** Links the main checkout's installed dependencies into the worktree and keeps the links out of git. */
async function linkDependencies(root: string, worktree: string): Promise<void> {
  const folders = [""];
  if (await exists(join(root, "packages"))) {
    for (const name of await readdir(join(root, "packages"))) folders.push(join("packages", name));
  }
  for (const folder of folders) {
    const source = join(root, folder, "node_modules");
    const target = join(worktree, folder, "node_modules");
    if ((await exists(source)) && (await exists(join(worktree, folder))) && !(await exists(target))) await symlink(source, target, "dir");
  }
  const exclude = join(await gitOk(["rev-parse", "--git-common-dir"], root).then((dir) => join(root, dir)), "info", "exclude");
  const text = await readFile(exclude, "utf8").catch(() => "");
  if (!text.split("\n").includes("node_modules")) await appendFile(exclude, `${text === "" || text.endsWith("\n") ? "" : "\n"}node_modules\n`);
}

/** Creates or reuses the story's branches and worktree (REQ-004/S-1). */
export async function startStory(context: StoryContext, at: string): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const status = await gateStatus(records, target, root, nodeFs);
  const steps = await readSteps(root);
  const problems = startProblems({ target, specsPassed: status.specs !== null, dependsOn: context.dependsOn, steps });
  if (problems.length > 0) return { ok: false, problems };

  if (!(await branchExists(root, names.integrationBranch))) await gitOk(["branch", names.integrationBranch, config.mainBranch], root);
  const created = !(await branchExists(root, names.storyBranch));
  if (created) await gitOk(["branch", names.storyBranch, names.integrationBranch], root);
  if (!(await exists(names.worktree))) {
    await git(["worktree", "prune"], root);
    await gitOk(["worktree", "add", "--quiet", names.worktree, names.storyBranch], root);
  }
  await linkDependencies(root, names.worktree);
  if (created) await appendStep(root, { at, level: config.level, target, step: "started" });
  return { ok: true, detail: names.worktree };
}
