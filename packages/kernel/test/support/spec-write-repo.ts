import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect } from "vitest";
import { git, jsonLines, PROJECT_FILES, REQ, STEPS, STORY, withoutTestChecks, type FakeClaude } from "./story-repo.ts";
import { repoRoot, type RunResult } from "./temp-workspace.ts";

/** REQ-028/S-5: a repository where REQ-010 has a written `request.md` and no spec file yet, for `fx spec write`. */

export const DARWIN = process.platform === "darwin";
export const PLATFORM_MESSAGE = "this platform cannot open a file without following a link";
export const REQUEST = `${REQ}/request.md`;
export const WORKTREE_NAME = "REQ-010-specs";
export const SPECS_BRANCH = "fx/REQ-010/specs";

/** The `request.md` a human wrote: Need and Scope, no `Stories` section yet. */
export const REQUEST_TEXT = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Arithmetic",
  "wave: W0",
  "components: [kernel]",
  "rules: [TST-001]",
  "---",
  "## Need",
  "Numbers.",
  "## Scope",
  "- Double and half.",
  "- Square.",
  "",
].join("\n");

/** The same text with the `Stories` list the spec writer adds, and nothing else changed. */
export const WRITTEN_REQUEST = `${REQUEST_TEXT}## Stories\n- S-1 — Double and half\n- S-2 — Square\n`;

const REQUEST_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];

/** A request checklist of `specs` for `target`. */
export function requestChecklist(target = "REQ-010"): string {
  return [
    "format: 1",
    "stage: specs",
    `target: ${target}`,
    "items:",
    ...REQUEST_ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQUEST}#scope`]),
    "",
  ].join("\n");
}

/** The six files a valid spec writer run leaves, by path from the repository root. */
export const AGENT_FILES: Readonly<Record<string, string>> = {
  [REQUEST]: WRITTEN_REQUEST,
  [STORY]: `${PROJECT_FILES[STORY] ?? ""}\n`,
  [`${REQ}/stories/S-2.md`]: `${PROJECT_FILES[`${REQ}/stories/S-2.md`] ?? ""}\n`,
  [`${REQ}/checklists/specs-S-1.yaml`]: `${PROJECT_FILES[`${REQ}/checklists/specs-S-1.yaml`] ?? ""}\n`,
  [`${REQ}/checklists/specs-S-2.yaml`]: `${PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? ""}\n`,
  [`${REQ}/checklists/specs.yaml`]: requestChecklist(),
};

export interface SpecRepo {
  /** The temporary folder holding the repository, its worktrees folder, the fakes and the canary. */
  readonly parent: string;
  /** The main checkout. */
  readonly root: string;
  /** The spec writer's worktree, which must not exist once a run ends. */
  readonly worktree: string;
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/**
 * Creates the project of `PROJECT_FILES` without REQ-010's folder, commits it, then writes REQ-010's
 * `request.md` uncommitted with empty `stories/` and `checklists/` folders; removes everything afterwards.
 */
export async function withSpecRepo<T>(fn: (repo: SpecRepo) => Promise<T>): Promise<T> {
  const parent = await mkdtemp(join(tmpdir(), "fx-spec-write-"));
  const root = join(parent, "demo");
  try {
    const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
    const project = Object.fromEntries(Object.entries(PROJECT_FILES).filter(([path]) => !path.startsWith(`${REQ}/`)));
    await writeFiles(root, { ...project, ".factory/profiles/node-ts.yaml": profile });
    await symlink(join(repoRoot, "node_modules"), join(root, "node_modules"), "dir");
    await git(["init", "-q", "-b", "main"], root);
    await writeFile(join(root, ".git", "info", "exclude"), "node_modules\n", { flag: "a" });
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await writeFiles(root, { [REQUEST]: REQUEST_TEXT });
    await mkdir(join(root, REQ, "stories"));
    await mkdir(join(root, REQ, "checklists"));
    return await fn({ parent, root, worktree: join(parent, "demo.worktrees", WORKTREE_NAME) });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

export function output(result: RunResult): string {
  return result.stdout + result.stderr;
}

export async function exists(path: string): Promise<boolean> {
  return readdir(dirname(path)).then(
    (names) => names.includes(path.slice(dirname(path).length + 1)),
    () => false,
  );
}

export async function branches(root: string): Promise<string[]> {
  return (await git(["branch", "--list", "--format=%(refname:short)"], root)).split("\n").filter((name) => name !== "");
}

export async function specWrittenRecords(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "spec_written");
}

/** The problems of a record, each checked to have the form `{ path, line, code, message }` of every other record. */
export function recordedProblems(record: Record<string, unknown>): { path: string; line: number; code: string; message: string }[] {
  const problems = record["problems"];
  expect(Array.isArray(problems), JSON.stringify(record)).toBe(true);
  const list = problems as Record<string, unknown>[];
  expect(list.length, JSON.stringify(record)).toBeGreaterThan(0);
  return list.map((item) => {
    expect(Object.keys(item).sort()).toEqual(["code", "line", "message", "path"]);
    expect(typeof item["path"]).toBe("string");
    expect(typeof item["line"]).toBe("number");
    expect(typeof item["code"]).toBe("string");
    expect(typeof item["message"]).toBe("string");
    return { path: String(item["path"]), line: Number(item["line"]), code: String(item["code"]), message: String(item["message"]) };
  });
}

/** The last `spec_written` record is a `fail` of REQ-010 whose problems are each printed with their code; returns their JSON. */
export async function expectFailRecord(root: string, count: number, printed: string): Promise<string> {
  const records = await specWrittenRecords(root);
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
export async function expectCleanedUp(repo: SpecRepo): Promise<void> {
  expect(await exists(repo.worktree)).toBe(false);
  expect(await branches(repo.root)).not.toContain(SPECS_BRANCH);
}

/** The main checkout's request folder holds what the human left: the request, empty `stories/` and `checklists/`. */
export async function expectNothingCopied(root: string, request = REQUEST_TEXT): Promise<void> {
  expect(await readdir(join(root, REQ, "stories"))).toEqual([]);
  expect(await readdir(join(root, REQ, "checklists"))).toEqual([]);
  expect(await readFile(join(root, REQUEST), "utf8")).toBe(request);
}

/** Step 0 off macOS: the platform refusal, no agent call, no worktree, nothing copied, a `fail` record. */
export async function expectPlatformRefusal(repo: SpecRepo, result: RunResult, fake: FakeClaude, count: number): Promise<void> {
  expect(result.code).toBe(1);
  expect(output(result)).toContain("SPEC_WRITE_COPY_UNSAFE");
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  expect(await exists(repo.worktree)).toBe(false);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
  await expectNothingCopied(repo.root);
  await expectFailRecord(repo.root, count, output(result));
}
