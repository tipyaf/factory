import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { jsonLines, REQ, STEPS, type FakeClaude } from "./story-repo.ts";
import { withArchitectRepo } from "./architect-repo.ts";
import { branches, exists, output, recordedProblems } from "./spec-write-repo.ts";
import type { RunResult } from "./temp-workspace.ts";

/** REQ-031/S-4: a repository where REQ-010 has a written `request.md` and no breakdown, plan nor story yet, for `fx spec breakdown`. */

export const DARWIN = process.platform === "darwin";
export const PLATFORM_MESSAGE = "this platform cannot open a file without following a link";
export const REQUEST = `${REQ}/request.md`;
export const BREAKDOWN = `${REQ}/breakdown.md`;
export const CHECKLIST = `${REQ}/checklists/breakdown.yaml`;
export const WORKTREE_NAME = "REQ-010-planner";
export const PLANNER_BRANCH = "fx/REQ-010/planner";

/** The `request.md` a human wrote: Need, two Scope items and an empty `Stories` section. */
export const REQUEST_TEXT = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Arithmetic",
  "wave: W0",
  "components: [kernel]",
  "rules: [CODE-004]",
  "---",
  "## Need",
  "Numbers.",
  "## Scope",
  "- Double a number.",
  "- Halve a number.",
  "## Stories",
  "",
].join("\n");

/** A valid breakdown of two stories on `kernel`, S-2 depending on S-1; `secondNeeds` false drops the `Needs` of S-2. */
export function breakdownText(secondNeeds = true): string {
  return [
    "---",
    "format: 1",
    "request: REQ-010",
    "---",
    "## Stories",
    "### S-1 — Double",
    "Component: kernel",
    "Depends on: none",
    "Needs: N-1",
    "",
    "### S-2 — Halve",
    "Component: kernel",
    "Depends on: S-1",
    ...(secondNeeds ? ["Needs: N-2"] : []),
    "",
  ].join("\n");
}

const ITEMS = ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"];

/** A breakdown checklist for `target`. */
export function checklistText(target = "REQ-010"): string {
  return [
    "format: 1",
    "stage: breakdown",
    `target: ${target}`,
    "items:",
    ...ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${BREAKDOWN}#stories`]),
    "",
  ].join("\n");
}

/** The two files a valid planner run leaves, by path from the repository root. */
export const AGENT_FILES: Readonly<Record<string, string>> = {
  [BREAKDOWN]: breakdownText(),
  [CHECKLIST]: checklistText(),
};

export interface PlannerRepo {
  /** The temporary folder holding the repository, its worktrees folder, the fakes and the canary. */
  readonly parent: string;
  /** The main checkout. */
  readonly root: string;
  /** The planner's worktree, which must not exist once a run ends. */
  readonly worktree: string;
}

/** The repository of REQ-030/S-5's tests with REQ-010's `request.md` (`requestText`, none when null) uncommitted, and `extra` files. */
export function withPlannerRepo<T>(
  fn: (repo: PlannerRepo) => Promise<T>,
  requestText: string | null = REQUEST_TEXT,
  extra: Readonly<Record<string, string>> = {},
): Promise<T> {
  return withArchitectRepo((repo) => fn({ parent: repo.parent, root: repo.root, worktree: join(repo.parent, "demo.worktrees", WORKTREE_NAME) }), requestText, extra);
}

export async function breakdownWrittenRecords(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "breakdown_written");
}

/** The last `breakdown_written` record is a `fail` of REQ-010 whose problems are each printed with their code; returns their JSON. */
export async function expectFailRecord(root: string, count: number, printed: string): Promise<string> {
  const records = await breakdownWrittenRecords(root);
  expect(records).toHaveLength(count);
  const record = records.at(-1) ?? {};
  expect(record["target"]).toBe("REQ-010");
  expect(record["result"]).toBe("fail");
  const problems = recordedProblems(record);
  for (const item of problems) {
    expect(printed, item.code).toContain(item.code);
    expect(printed, item.message).toContain(item.message);
  }
  return JSON.stringify(problems);
}

/** The worktree and the branch of the run are gone. */
export async function expectCleanedUp(repo: PlannerRepo): Promise<void> {
  expect(await exists(repo.worktree)).toBe(false);
  expect(await branches(repo.root)).not.toContain(PLANNER_BRANCH);
}

/** The main checkout's request folder holds what the human left: the request only (and `checklists` when the test made it a link). */
export async function expectNothingCopied(root: string, request = REQUEST_TEXT): Promise<void> {
  const names = (await readdir(join(root, REQ))).filter((name) => name !== "checklists");
  expect(names).toEqual(["request.md"]);
  expect(await exists(join(root, BREAKDOWN))).toBe(false);
  expect(await exists(join(root, CHECKLIST))).toBe(false);
  expect(await readFile(join(root, REQUEST), "utf8")).toBe(request);
}

/** Step 0 off macOS: the platform refusal, no agent call, no worktree, nothing copied, a `fail` record. */
export async function expectPlatformRefusal(repo: PlannerRepo, result: RunResult, fake: FakeClaude, count: number): Promise<void> {
  expect(result.code).toBe(1);
  expect(output(result)).toContain("BREAKDOWN_WRITE_COPY_UNSAFE");
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  expect(await exists(repo.worktree)).toBe(false);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
  await expectNothingCopied(repo.root);
  await expectFailRecord(repo.root, count, output(result));
}

export { branches, exists, output, recordedProblems };
