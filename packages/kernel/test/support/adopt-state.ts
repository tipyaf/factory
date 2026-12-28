import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INTEGRATION } from "./integration-commit.ts";
import { git, jsonLines, stateFiles, STEPS, TARGET, type StoryRepo } from "./story-repo.ts";

export const STORY_BRANCH = "fx/REQ-010/S-1";

type Row = Record<string, unknown>;

/** The step records of REQ-010/S-1 with this name. */
export async function ofStep(root: string, step: string): Promise<Row[]> {
  return (await jsonLines(root, STEPS)).filter((row) => row["target"] === TARGET && row["step"] === step);
}

/** Removes the records of REQ-010/S-1 with these names, as a kill just before they were written; returns them. */
export async function dropSteps(root: string, names: readonly string[]): Promise<Row[]> {
  const rows = await jsonLines(root, STEPS);
  const dropped = rows.filter((row) => row["target"] === TARGET && names.includes(String(row["step"])));
  if (dropped.length === 0) throw new Error(`no record to remove: ${names.join(", ")}`);
  const kept = rows.filter((row) => !dropped.includes(row));
  await writeFile(join(root, STEPS), kept.map((row) => `${JSON.stringify(row)}\n`).join(""));
  return dropped;
}

/** The record without its time, which an adopted record does not share with the removed one. */
export function untimed(row: Row | undefined): Row {
  return Object.fromEntries(Object.entries(row ?? {}).filter(([key]) => key !== "at"));
}

/** What `fx story run` prints for an adopted record: the commit may be shortened. */
export function adopted(step: string, commit: string): string {
  return `adopted ${step} from ${commit.slice(0, 7)}`;
}

/** Puts the worktree of a landed story back on its branch, without the dependencies that a check would need. */
export async function restoreWorktree(repo: StoryRepo): Promise<string> {
  const worktree = join(repo.worktrees, "REQ-010-S-1");
  await git(["worktree", "add", "-q", worktree, STORY_BRANCH], repo.root);
  return worktree;
}

/** Everything a run may change: the state files, the branches and tags, and the worktrees. */
export async function everything(root: string): Promise<{ state: Record<string, string>; refs: string; worktrees: string }> {
  return {
    state: await stateFiles(root),
    refs: await git(["for-each-ref", "--format=%(refname) %(objectname)"], root),
    worktrees: await git(["worktree", "list", "--porcelain"], root),
  };
}

/** Moves the integration branch back to `commit`. */
export async function integrationAt(root: string, commit: string): Promise<void> {
  await git(["update-ref", `refs/heads/${INTEGRATION}`, commit], root);
}
