import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { branchExists, git, holdingWorktreeList, LIST_LOCK_HELD, type LockedGit } from "../git/git.ts";
import { checkCostCaps } from "../measure/caps.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, GATES_FILE, OVERRIDES_FILE, parseJsonLines, type Actor, type OverrideRecord } from "../state/records.ts";
import { readRunRecords } from "../state/runs.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { backupTag, changedPaths, parseWorktrees, planRestart, type Worktree } from "../story/restart.ts";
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

const tipOf = async (root: string, ref: string): Promise<string | undefined> => {
  const result = await git(["rev-parse", "-q", "--verify", ref], root);
  return result.code === 0 ? result.stdout.trim() : undefined;
};

/** The worktrees of the repository, each by its real path. */
async function listWorktrees(root: string): Promise<Worktree[]> {
  const worktrees = parseWorktrees((await git(["worktree", "list", "--porcelain"], root)).stdout);
  return Promise.all(worktrees.map(async (entry) => ({ ...entry, path: await real(entry.path) })));
}

async function uncommittedIn(worktree: string): Promise<string[]> {
  return changedPaths((await git(["status", "--porcelain", "--untracked-files=all"], worktree)).stdout);
}

/** What the restart found at its first look, and judged. */
interface Looked {
  readonly storyTip: string | undefined;
  readonly own: Worktree | undefined;
  readonly ownWorktree: string;
}

/** What was written or committed since that look; undefined when nothing was. */
async function madeMeanwhile({ root, names }: StoryContext, { storyTip, own, ownWorktree }: Looked): Promise<string | undefined> {
  const now = (await listWorktrees(root)).find((entry) => entry.path === ownWorktree);
  const files = now !== undefined && (await exists(names.worktree)) ? await uncommittedIn(names.worktree) : [];
  if (files.length > 0) return `uncommitted changes of ${names.worktree}: ${files.join(", ")}`;
  const moved = now?.head !== own?.head || now?.branch !== own?.branch || (await tipOf(root, `refs/heads/${names.storyBranch}`)) !== storyTip;
  return moved ? `a commit or a checkout in ${names.worktree} or on ${names.storyBranch}` : undefined;
}

/** Removes the worktree and the story branch, unless something was made there meanwhile; why they stay, or null. */
async function removeStory(context: StoryContext, looked: Looked, locked: LockedGit): Promise<string | null> {
  const { names } = context;
  const made = await madeMeanwhile(context, looked);
  if (made !== undefined) return `made while the restart ran, so nothing was removed (run it again): ${made}`;
  if (looked.own === undefined) {
    await locked(["worktree", "prune"]);
  } else {
    const removed = await locked(["worktree", "remove", "--force", names.worktree]);
    if (removed.code !== 0) return `git worktree remove failed: ${removed.stderr.trim()}`;
  }
  const deleted = await locked(["branch", "-D", names.storyBranch]);
  return deleted.code === 0 ? null : `git branch -D failed: ${deleted.stderr.trim()}`;
}

/** `fx story restart`: puts the story branch aside in a tag, records it, and removes the branch and its worktree (REQ-034/S-2). */
export async function restartStory(context: StoryContext, reason: string, cause: string, clock: Clock, actor?: Actor): Promise<RestartOutcome> {
  const { root, target, names, config } = context;
  const storyRef = `refs/heads/${names.storyBranch}`;
  const storyTip = (await branchExists(root, names.storyBranch)) ? await tipOf(root, storyRef) : undefined;
  const integrationTip = (await tipOf(root, `refs/heads/${names.integrationBranch}`)) ?? "";
  const steps = await readSteps(root);
  const red = liveSteps(steps).findLast((record) => record.target === target && record.step === "red");
  // a story text changed since its red is something a restart does, even when the integration tip is already in the branch
  const bodyChanged = red !== undefined && storyBodyChanged(red.story, context.storyText);
  const integrationInStory =
    !bodyChanged && storyTip !== undefined && integrationTip !== "" && (await git(["merge-base", "--is-ancestor", integrationTip, storyTip], root)).code === 0;
  const ownWorktree = await real(names.worktree);
  const registered = await listWorktrees(root);
  const checkedOutElsewhere = registered.filter((entry) => entry.branch === storyRef && entry.path !== ownWorktree).map((entry) => entry.path);
  const own = registered.find((entry) => entry.path === ownWorktree);
  const present = own !== undefined && (await exists(names.worktree));
  // git still lists the `HEAD` of a worktree whose folder is gone
  const loose = own?.branch === undefined ? own?.head : undefined;
  const held = loose !== undefined && storyTip !== undefined && (await git(["merge-base", "--is-ancestor", loose, storyTip], root)).code === 0;
  const head = storyTip === undefined || held ? undefined : loose;
  const detached = head === undefined ? undefined : { commit: head, tagAt: await tipOf(root, `refs/tags/${backupTag(target, head)}-head`) };
  const uncommitted = present ? await uncommittedIn(names.worktree) : [];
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
    tagAt: tagFor === undefined ? undefined : await tipOf(root, `refs/tags/${tagFor}`),
    spent,
    cap: caps.story,
    worktree: names.worktree,
    ...(detached === undefined ? {} : { detached }),
    ...(actor === undefined ? {} : { actor }),
  });
  if (!plan.ok) return { ok: false, problems: plan.problems };

  const tags: [string | undefined, string | undefined][] = [[plan.tag, storyTip], [plan.headTag, head]];
  for (const [tag, commit] of tags) {
    if (tag === undefined || commit === undefined || (await tipOf(root, `refs/tags/${tag}`)) !== undefined) continue;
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
  // One hold of the lock of the list: no wait for it stands between this second look and the removals.
  const stays = await holdingWorktreeList(root, (locked) => removeStory(context, { storyTip, own, ownWorktree }, locked));
  if (stays !== null) return failed(stays ?? LIST_LOCK_HELD);
  return { ok: true, tag: plan.tag, ...(plan.headTag === undefined ? {} : { headTag: plan.headTag }), finished: plan.resume === true };
}
