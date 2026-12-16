import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect } from "vitest";
import { git, jsonLines, PROJECT_FILES, REQ, STEPS, withoutTestChecks, type FakeClaude } from "./story-repo.ts";
import { branches, exists, output, recordedProblems } from "./spec-write-repo.ts";
import { repoRoot, type RunResult } from "./temp-workspace.ts";

/** REQ-030/S-5: a repository where REQ-010 has a written `request.md` and no plan nor story yet, for `fx spec architect`. */

export const DARWIN = process.platform === "darwin";
export const PLATFORM_MESSAGE = "this platform cannot open a file without following a link";
export const REQUEST = `${REQ}/request.md`;
export const PLAN = `${REQ}/architecture.md`;
export const PROPOSAL = `${REQ}/adr/P-1.md`;
export const CHECKLIST = `${REQ}/checklists/architecture.yaml`;
export const WORKTREE_NAME = "REQ-010-architect";
export const ARCHITECT_BRANCH = "fx/REQ-010/architect";

/** The `request.md` a human wrote: Need, Scope and an empty `Stories` section. */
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
  "- Double and half.",
  "## Stories",
  "",
].join("\n");

const CODE_004 = "---\nformat: 1\nid: CODE-004\nkind: mandatory\n---\nDecisions live in pure functions.\n";

/** A valid plan citing `CODE-004` and `P-1`; `uncited` drops the citation of the second decision. */
export function planText(uncited = false): string {
  return [
    "---",
    "format: 1",
    "request: REQ-010",
    "---",
    "## Modules",
    "The kernel gains a math module.",
    "## Interfaces",
    "- `double` — (n: number) => number",
    "## Data changes",
    "None.",
    "## Stories",
    "### S-1 — Double and half",
    "Component: kernel",
    "Depends on: none",
    "Interfaces: double",
    "Predicted files:",
    "- packages/kernel/src/math.ts",
    "## Decisions",
    "- D-1 — Double with one pure function (cites: CODE-004)",
    uncited ? "- D-2 — Keep the math in one module" : "- D-2 — Keep the math in one module (cites: P-1)",
    "## Risks",
    "None.",
    "",
  ].join("\n");
}

export const PROPOSAL_TEXT = [
  "---",
  "format: 1",
  "id: P-1",
  "title: Keep the math in one module",
  "---",
  "## Context",
  "Two operations share their checks.",
  "## Decision",
  "One module holds them.",
  "## Consequences",
  "One file to read.",
  "",
].join("\n");

const ANCHORS: readonly [string, string][] = [
  ["stories-mapped", "stories"],
  ["interfaces-defined", "interfaces"],
  ["files-predicted", "stories"],
  ["choices-cited", "decisions"],
];

/** An architecture checklist for `target`. */
export function checklistText(target = "REQ-010"): string {
  return [
    "format: 1",
    "stage: architecture",
    `target: ${target}`,
    "items:",
    ...ANCHORS.flatMap(([id, anchor]) => [`  - id: ${id}`, "    state: covered", `    anchor: ${PLAN}#${anchor}`]),
    "",
  ].join("\n");
}

/** The three files a valid architect run leaves, by path from the repository root. */
export const AGENT_FILES: Readonly<Record<string, string>> = {
  [PLAN]: planText(),
  [PROPOSAL]: PROPOSAL_TEXT,
  [CHECKLIST]: checklistText(),
};

export interface ArchitectRepo {
  /** The temporary folder holding the repository, its worktrees folder, the fakes and the canary. */
  readonly parent: string;
  /** The main checkout. */
  readonly root: string;
  /** The architect's worktree, which must not exist once a run ends. */
  readonly worktree: string;
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/**
 * Creates the project of `PROJECT_FILES` without REQ-010's folder and with the rule `CODE-004`, commits it, then writes
 * REQ-010's `request.md` (`requestText`, none when null) uncommitted, and `extra` files; removes everything afterwards.
 */
export async function withArchitectRepo<T>(
  fn: (repo: ArchitectRepo) => Promise<T>,
  requestText: string | null = REQUEST_TEXT,
  extra: Readonly<Record<string, string>> = {},
): Promise<T> {
  const parent = await mkdtemp(join(tmpdir(), "fx-architect-"));
  const root = join(parent, "demo");
  try {
    const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
    const project = Object.fromEntries(Object.entries(PROJECT_FILES).filter(([path]) => !path.startsWith(`${REQ}/`)));
    await writeFiles(root, { ...project, ".factory/rules/CODE-004.md": CODE_004, ".factory/profiles/node-ts.yaml": profile });
    await symlink(join(repoRoot, "node_modules"), join(root, "node_modules"), "dir");
    await git(["init", "-q", "-b", "main"], root);
    await writeFile(join(root, ".git", "info", "exclude"), "node_modules\n", { flag: "a" });
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await mkdir(join(root, REQ), { recursive: true });
    if (requestText !== null) await writeFiles(root, { [REQUEST]: requestText });
    await writeFiles(root, extra);
    return await fn({ parent, root, worktree: join(parent, "demo.worktrees", WORKTREE_NAME) });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

export async function architectWrittenRecords(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "architect_written");
}

/** The last `architect_written` record is a `fail` of REQ-010 whose problems are each printed with their code; returns their JSON. */
export async function expectFailRecord(root: string, count: number, printed: string): Promise<string> {
  const records = await architectWrittenRecords(root);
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
export async function expectCleanedUp(repo: ArchitectRepo): Promise<void> {
  expect(await exists(repo.worktree)).toBe(false);
  expect(await branches(repo.root)).not.toContain(ARCHITECT_BRANCH);
}

/** The main checkout's request folder holds what the human left: the request only (and `adr` when the test made it a link). */
export async function expectNothingCopied(root: string, request = REQUEST_TEXT): Promise<void> {
  const names = (await readdir(join(root, REQ))).filter((name) => name !== "adr");
  expect(names).toEqual(["request.md"]);
  expect(await exists(join(root, PLAN))).toBe(false);
  expect(await exists(join(root, PROPOSAL))).toBe(false);
  expect(await exists(join(root, CHECKLIST))).toBe(false);
  expect(await readFile(join(root, REQUEST), "utf8")).toBe(request);
}

/** Step 0 off macOS: the platform refusal, no agent call, no worktree, nothing copied, a `fail` record. */
export async function expectPlatformRefusal(repo: ArchitectRepo, result: RunResult, fake: FakeClaude, count: number): Promise<void> {
  expect(result.code).toBe(1);
  expect(output(result)).toContain("ARCH_WRITE_COPY_UNSAFE");
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  expect(await exists(repo.worktree)).toBe(false);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
  await expectNothingCopied(repo.root);
  await expectFailRecord(repo.root, count, output(result));
}

export { branches, exists, output, recordedProblems };
