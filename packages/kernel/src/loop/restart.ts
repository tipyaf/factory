import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { branchExists, git } from "../git/git.ts";
import { checkCostCaps } from "../measure/caps.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, GATES_FILE, OVERRIDES_FILE, parseJsonLines, type Actor, type OverrideRecord } from "../state/records.ts";
import { readRunRecords } from "../state/runs.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { backupTag, changedPaths, parseWorktrees, planRestart } from "../story/restart.ts";
import { storyBodyChanged } from "../story/retry.ts";
import { liveSteps } from "../story/steps.ts";
import { readCostCaps } from "../story/config.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { exists } from "./util.ts";

export type RestartOutcome =
  | { readonly ok: false; readonly problems: readonly Problem[] }
  | { readonly ok: true; readonly tag: string; readonly headTag?: string; readonly finished: boolean };

const failed = (message: string): RestartOutcome => ({ ok: false, problems: [problem("RESTART_GIT_FAILED", message, 1)] });

async function real(path: string): Promise<string> {
  return realpath(path).catch(() => path);
}

/** The commit of a worktree `HEAD` that is on no branch and that the story tip does not hold. */
async function looseHead(worktree: string, storyTip: string): Promise<string | undefined> {
  if ((await git(["symbolic-ref", "-q", "HEAD"], worktree)).code === 0) return undefined;
  const head = (await git(["rev-parse", "HEAD"], worktree)).stdout.trim();
  return (await git(["merge-base", "--is-ancestor", head, storyTip], worktree)).code === 0 ? undefined : head;
}

/** `fx story restart`: puts the story branch aside in a tag, records it, and removes the branch and its worktree (REQ-034/S-2). */
export async function restartStory(context: StoryContext, reason: string, cause: string, clock: Clock, actor?: Actor): Promise<RestartOutcome> {
  const { root, target, names, config } = context;
  const storyRef = `refs/heads/${names.storyBranch}`;
  const tipOf = async (ref: string): Promise<string | undefined> => {
    const result = await git(["rev-parse", "-q", "--verify", ref], root);
    return result.code === 0 ? result.stdout.trim() : undefined;
  };
  const storyTip = (await branchExists(root, names.storyBranch)) ? await tipOf(storyRef) : undefined;
  const integrationTip = (await tipOf(`refs/heads/${names.integrationBranch}`)) ?? "";
  const steps = await readSteps(root);
  const red = liveSteps(steps).findLast((record) => record.target === target && record.step === "red");
  // a story text changed since its red is something a restart does, even when the integration tip is already in the branch
  const bodyChanged = red !== undefined && storyBodyChanged(red.story, context.storyText);
  const integrationInStory =
    !bodyChanged && storyTip !== undefined && integrationTip !== "" && (await git(["merge-base", "--is-ancestor", integrationTip, storyTip], root)).code === 0;
  const ownWorktree = await real(names.worktree);
  const worktrees = parseWorktrees((await git(["worktree", "list", "--porcelain"], root)).stdout);
  const registered = await Promise.all(worktrees.map(async (entry) => ({ ...entry, path: await real(entry.path) })));
  const checkedOutElsewhere = registered.filter((entry) => entry.branch === storyRef && entry.path !== ownWorktree).map((entry) => entry.path);
  const hasWorktree = registered.some((entry) => entry.path === ownWorktree);
  const present = hasWorktree && (await exists(names.worktree));
  const head = present && storyTip !== undefined ? await looseHead(names.worktree, storyTip) : undefined;
  const detached = head === undefined ? undefined : { commit: head, tagAt: await tipOf(`refs/tags/${backupTag(target, head)}-head`) };
  const uncommitted = present ? changedPaths((await git(["status", "--porcelain", "--untracked-files=all"], names.worktree)).stdout) : [];
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const caps = readCostCaps(projectText);
  const spent = checkCostCaps(await readRunRecords(root), target, caps, await readSteps(root)).story;
  const name = (await git(["config", "user.name"], root)).stdout.trim();
  const overrides = parseJsonLines<OverrideRecord>((await nodeFs.readText(join(root, OVERRIDES_FILE))) ?? "");
  const tagFor = storyTip === undefined ? undefined : backupTag(target, storyTip);
  const plan = planRestart({
    steps,
    overrides,
    target,
    reason,
    cause,
    by: name === "" ? "unknown" : name,
    level: config.level,
    at: clock(),
    storyTip,
    integrationTip,
    integrationInStory,
    uncommitted,
    checkedOutElsewhere,
    tagAt: tagFor === undefined ? undefined : await tipOf(`refs/tags/${tagFor}`),
    spent,
    cap: caps.story,
    worktree: names.worktree,
    ...(detached === undefined ? {} : { detached }),
    ...(actor === undefined ? {} : { actor }),
  });
  if (!plan.ok) return { ok: false, problems: plan.problems };

  const tags: [string | undefined, string | undefined][] = [[plan.tag, storyTip], [plan.headTag, head]];
  for (const [tag, commit] of tags) {
    if (tag === undefined || commit === undefined || (await tipOf(`refs/tags/${tag}`)) !== undefined) continue;
    const tagged = await git(["tag", tag, commit], root);
    if (tagged.code !== 0) return failed(`git tag ${tag} failed: ${tagged.stderr.trim()}`);
  }
  if (!plan.resume) {
    try {
      // the `restarted` step marks the records as written (a re-run resumes on it), so it goes last
      await appendRecord(join(root, OVERRIDES_FILE), plan.override);
      await appendRecord(join(root, GATES_FILE), plan.gate);
      await appendStep(root, plan.step);
    } catch (error) {
      return failed(`the records of the restart were not appended: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (hasWorktree) {
    const removed = await git(["worktree", "remove", "--force", names.worktree], root);
    if (removed.code !== 0) return failed(`git worktree remove failed: ${removed.stderr.trim()}`);
  } else {
    await git(["worktree", "prune"], root);
  }
  const deleted = await git(["branch", "-D", names.storyBranch], root);
  if (deleted.code !== 0) return failed(`git branch -D failed: ${deleted.stderr.trim()}`);
  return { ok: true, tag: plan.tag, ...(plan.headTag === undefined ? {} : { headTag: plan.headTag }), finished: plan.resume === true };
}
