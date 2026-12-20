import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OTHER_REQUEST_TEXT, put, stepLine, STEPS } from "./schedule-state.ts";
import { appendLine, git, PROJECT_FILES, REQ, STORY, type StoryRepo, withStoryRepo } from "./story-repo.ts";

/** REQ-033/S-8: a repository of three requests whose footprints share files, moved through git and the records. */

export const A_FILE = "packages/kernel/src/a.ts";
export const MATH = "packages/kernel/src/math.ts";
export const INTEGRATION_010 = "fx/REQ-010/integration";
export const INTEGRATION_012 = "fx/REQ-012/integration";

const S1 = PROJECT_FILES[STORY] ?? "";
const S2 = PROJECT_FILES[`${REQ}/stories/S-2.md`] ?? "";

/** REQ-010's stories: S-1 predicts `a.ts`, S-2 (still after S-1) predicts `a.ts` and `Math.ts`. */
export const WORLD_FILES: Readonly<Record<string, string>> = {
  [STORY]: S1.replace("  - packages/kernel/src/math.ts", `  - ${A_FILE}`),
  [`${REQ}/stories/S-2.md`]: S2.replace("  - packages/kernel/src/square.ts", `  - ${A_FILE}\n  - packages/kernel/src/Math.ts`),
};

function oneStory(request: string, predicted: string): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    `request: ${request}`,
    "title: Area",
    "component: kernel",
    "predicted_files:",
    `  - ${predicted}`,
    "rules: [TST-001]",
    "---",
    "## Behaviour",
    "Area.",
    "## Acceptance criteria",
    "### AC-1 — Computes",
    "Given a shape",
    "When it is measured",
    "Then it works",
    "Level: unit",
    "",
  ].join("\n");
}

/** Adds a request made of a `request.md` and one story `S-1` predicting `predicted`. */
export async function addRequest(root: string, request: string, predicted: string): Promise<void> {
  await put(root, `.factory/requests/${request}/request.md`, OTHER_REQUEST_TEXT.replace("id: REQ-011", `id: ${request}`));
  await put(root, `.factory/requests/${request}/stories/S-1.md`, oneStory(request, predicted));
}

/** `withStoryRepo` with REQ-010's stories of `WORLD_FILES`, REQ-011 (`b.ts`) and, unless `withTwelve` is false, REQ-012 (`Math.ts`), committed. */
export async function withWorldRepo(fn: (repo: StoryRepo) => Promise<void>, withTwelve = true): Promise<void> {
  await withStoryRepo(async (repo) => {
    await addRequest(repo.root, "REQ-011", "packages/kernel/src/b.ts");
    if (withTwelve) await addRequest(repo.root, "REQ-012", "packages/kernel/src/Math.ts");
    await git(["add", "-A"], repo.root);
    await git(["commit", "-q", "-m", "requests"], repo.root);
    await fn(repo);
  }, WORLD_FILES);
}

/** Commits `path` with `text` on the branch checked out at `cwd`. */
export async function commitFile(cwd: string, path: string, text: string): Promise<void> {
  await put(cwd, path, text);
  await git(["add", "--", path], cwd);
  await git(["commit", "-q", "-m", `change ${path}`], cwd);
}

/** The second state: `started` records for the given stories, their integration branches at the tip of `main`, then a commit of `math.ts` on `main`. */
export async function secondState(root: string, requests: readonly string[]): Promise<void> {
  for (const request of requests) {
    await appendLine(root, STEPS, stepLine(`${request}/S-1`, "started"));
    await git(["branch", `fx/${request}/integration`, "main"], root);
  }
  await commitFile(root, MATH, "export const pi = 3;\n");
}

/** Commits `path` on `branch` in a temporary worktree, removed afterwards. */
export async function commitOnBranch(root: string, branch: string, path: string, text: string): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-world-"));
  const worktree = join(parent, "wt");
  try {
    await git(["worktree", "add", "-q", worktree, branch], root);
    await commitFile(worktree, path, text);
    await git(["worktree", "remove", "--force", worktree], root);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}
