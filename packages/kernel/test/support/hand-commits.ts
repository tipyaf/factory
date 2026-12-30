import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect } from "vitest";
import { exists } from "../../src/loop/util.ts";
import { ofStep, STORY_BRANCH } from "./adopt-state.ts";
import { INTEGRATION, RESTART_WAYS } from "./integration-commit.ts";
import { fx, git, jsonLines, REQ, TARGET, type StoryRepo } from "./story-repo.ts";

/** REQ-078/S-2: commits made by hand on the story branch, and the landing that refuses them. */

/** A path that no author of REQ-010/S-1 may write. */
export const CI_FILE = ".github/workflows/ci.yml";
export const CI = { [CI_FILE]: "on: push\n" };
export const HOST_FOLDER = "packages/kernel/test/integration/host";

/** Writes the files, read-only or ignored ones too, and commits them; returns the full object id. */
export async function commitByHand(checkout: string, subject: string, files: Readonly<Record<string, string>>): Promise<string> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(checkout, path)), { recursive: true });
    await chmod(join(checkout, path), 0o644).catch(() => undefined);
    await writeFile(join(checkout, path), text);
  }
  await git(["add", "-f", "--", ...Object.keys(files)], checkout);
  await git(["commit", "-q", "--no-verify", "-m", subject], checkout);
  return git(["rev-parse", "HEAD"], checkout);
}

/** The commit of the branch itself, whatever tag has its name. */
export function tipOf(root: string, branch: string): Promise<string> {
  return git(["rev-parse", `refs/heads/${branch}`], root);
}

/** How a problem names a commit. */
export function named(commit: string, subject: string): string {
  return `STORY_BRANCH_MOVED commit ${commit.slice(0, 7)} "${subject}" of ${TARGET} `;
}

export const TAKE_OFF = `; take it off the story branch, then run fx story retry; ${RESTART_WAYS}`;
export const NAME_OR_TAKE_OFF = `; name the paths in predicted_files with fx spec amend to keep them, or take it off the story branch, then run fx story retry; ${RESTART_WAYS}`;

export interface Refused {
  readonly output: string;
  /** The `defect` records of the story. */
  readonly defects: readonly Record<string, unknown>[];
  /** Whether the `build` gate left a record or a checklist. */
  readonly gate: { readonly record: boolean; readonly checklist: boolean };
}

/** `fx story land` exits 1 and moves neither the story branch nor the integration branch. */
export async function landRefused(repo: StoryRepo, env: Readonly<Record<string, string>> = {}): Promise<Refused> {
  const before = [await tipOf(repo.root, STORY_BRANCH), await tipOf(repo.root, INTEGRATION)];
  const result = await fx(["story", "land", TARGET], repo.root, env);
  const output = result.stdout + result.stderr;
  expect(result.code, output).toBe(1);
  expect([await tipOf(repo.root, STORY_BRANCH), await tipOf(repo.root, INTEGRATION)], output).toEqual(before);
  expect(await ofStep(repo.root, "landed")).toEqual([]);
  const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
  return {
    output,
    defects: await ofStep(repo.root, "defect"),
    gate: {
      record: gates.some((row) => row["stage"] === "build" && row["target"] === TARGET),
      checklist: await exists(join(repo.root, REQ, "checklists", "build-S-1.yaml")),
    },
  };
}
