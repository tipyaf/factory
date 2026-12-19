import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, vi } from "vitest";
import { git, jsonLines, PROJECT_FILES, REQ, STEPS, withoutTestChecks, type FakeClaude } from "./story-repo.ts";
import { ANSWERS, CHECKLIST_TEXT, DECISIONS, DESIGN_CHECKLIST, DOMAIN, DOMAIN_TEXT, QUESTIONS, RULE_FILE, RULE_TEXT } from "./design-dossier.ts";
import { branches, exists, recordedProblems } from "./spec-write-repo.ts";
import { repoRoot } from "./temp-workspace.ts";

/** REQ-032/S-5: a repository where REQ-010 has a written `request.md` and, unless a test adds it, no dossier yet, for `runDesigner`. */

export const DARWIN = process.platform === "darwin";
export const PLATFORM_MESSAGE = "this platform cannot open a file without following a link";
export const REQUEST = `${REQ}/request.md`;
export const WORKTREE_NAME = "REQ-010-designer";
export const DESIGNER_BRANCH = "fx/REQ-010/designer";

/** The `request.md` a human wrote: Need, two Scope items and an empty `Stories` section. */
export const REQUEST_TEXT = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Arithmetic",
  "wave: W0",
  "components: [kernel]",
  "rules: [CODE-002]",
  "---",
  "## Need",
  "Numbers.",
  "## Scope",
  "- Double a number.",
  "- Halve a number.",
  "## Stories",
  "",
].join("\n");

const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

/** A decisions file of one decision, D-1, made by `decidedBy` after `question`. */
export function decisionsText(decidedBy = "factory", question = "Q-2"): string {
  return `${[
    ...FRONT,
    "## Decisions",
    "",
    "### D-1 — Halve toward zero",
    `Decided by: ${decidedBy}`,
    "Cites: CODE-002",
    "Why: an integer stays an integer.",
    `Question: ${question}`,
  ].join("\n")}\n`;
}

export const Q1_QUESTION = "Question: Which numbers are accepted?";

/** A questions file with Q-1 blocking and Q-2 not blocking; `secondWhy` false drops the `Why` of Q-2, `q1Question` replaces Q-1's `Question` line. */
export function questionsText(secondWhy = true, q1Question = Q1_QUESTION): string {
  return `${[
    ...FRONT,
    "## Questions",
    "",
    "### Q-1 — Accepted numbers",
    q1Question,
    "Blocking: yes",
    "Blocks: the Scope item Double a number",
    "Recommended: integers only",
    "Why: fractions change every result",
    "Rules: none",
    "",
    "### Q-2 — Rounding",
    "Question: How does an odd number halve?",
    "Blocking: no",
    "Blocks: nothing",
    "Recommended: toward zero",
    ...(secondWhy ? ["Why: an integer stays an integer"] : []),
    "Rules: CODE-002",
  ].join("\n")}\n`;
}

/** A design checklist for `target`, its six items covered. */
export function checklistText(target = "REQ-010"): string {
  return CHECKLIST_TEXT.replace("target: REQ-010", `target: ${target}`);
}

/** The person's answer to Q-1, typed. */
export const TYPED_ANSWERS = `${[...FRONT, "## Answers", "", "### Q-1", "Answer: integers and nothing else", "Source: typed"].join("\n")}\n`;

/** The four files a valid designer run leaves, by path from the repository root. */
export const AGENT_FILES: Readonly<Record<string, string>> = {
  [DOMAIN]: DOMAIN_TEXT,
  [DECISIONS]: decisionsText(),
  [QUESTIONS]: questionsText(),
  [DESIGN_CHECKLIST]: checklistText(),
};

export { ANSWERS, DECISIONS, DESIGN_CHECKLIST, DOMAIN, QUESTIONS };

export interface DesignerRepo {
  /** The temporary folder holding the repository, its worktrees folder, the fakes and the canary. */
  readonly parent: string;
  /** The main checkout. */
  readonly root: string;
  /** The designer's worktree, which must not exist once a run ends. */
  readonly worktree: string;
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/**
 * Creates the project of `PROJECT_FILES` without REQ-010's folder and with the rule `CODE-002`, commits it, then writes
 * REQ-010's `request.md` (`requestText`, none when null) uncommitted, and `extra` files; removes everything afterwards.
 */
export async function withDesignerRepo<T>(
  fn: (repo: DesignerRepo) => Promise<T>,
  requestText: string | null = REQUEST_TEXT,
  extra: Readonly<Record<string, string>> = {},
): Promise<T> {
  const parent = await mkdtemp(join(tmpdir(), "fx-designer-"));
  const root = join(parent, "demo");
  try {
    const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
    const project = Object.fromEntries(Object.entries(PROJECT_FILES).filter(([path]) => !path.startsWith(`${REQ}/`)));
    await writeFiles(root, { ...project, [RULE_FILE]: RULE_TEXT, ".factory/profiles/node-ts.yaml": profile });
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

export interface Returned {
  readonly ok: boolean;
  readonly files: readonly string[];
  readonly problems: readonly { readonly code: string; readonly message: string }[];
  /** What the call wrote to this process's stdout and stderr. */
  readonly printed: string;
}

/** Calls `call` in this process with the fake `claude` as the engine's binary; collects what it returns and what it prints. */
export async function inProcess(fake: FakeClaude, call: () => Promise<unknown>): Promise<Returned> {
  const saved = Object.fromEntries(Object.keys(fake.env).map((name) => [name, process.env[name]]));
  Object.assign(process.env, fake.env);
  let printed = "";
  const capture = (chunk: unknown): boolean => {
    printed += String(chunk);
    return true;
  };
  const out = vi.spyOn(process.stdout, "write").mockImplementation(capture);
  const err = vi.spyOn(process.stderr, "write").mockImplementation(capture);
  try {
    const value = (await call()) as Record<string, unknown>;
    return {
      ok: value["ok"] === true,
      files: (value["files"] ?? []) as string[],
      problems: (value["problems"] ?? []) as Returned["problems"],
      printed,
    };
  } finally {
    out.mockRestore();
    err.mockRestore();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  }
}

/** The returned problems, one line each: `<code> <message>`. */
export function problemLines(result: Returned): string {
  return result.problems.map((item) => `${item.code} ${item.message}`).join("\n");
}

export async function designWrittenRecords(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "design_written");
}

/** There are `count` `design_written` records; the last is a `fail` of REQ-010 whose problems are the returned ones, by code and message. */
export async function expectFailRecord(root: string, count: number, result: Returned): Promise<Record<string, unknown>> {
  const records = await designWrittenRecords(root);
  expect(records).toHaveLength(count);
  const record = records.at(-1) ?? {};
  expect(record["target"]).toBe("REQ-010");
  expect(record["result"]).toBe("fail");
  expect(recordedProblems(record).map((item) => [item.code, item.message])).toEqual(result.problems.map((item) => [item.code, item.message]));
  return record;
}

/** The worktree and the branch of the run are gone. */
export async function expectCleanedUp(repo: DesignerRepo): Promise<void> {
  expect(await exists(repo.worktree)).toBe(false);
  expect(await branches(repo.root)).not.toContain(DESIGNER_BRANCH);
}

/** The single problem of step 0 off macOS (or with `followAny: false`): the platform refusal. */
export function expectPlatformProblem(result: Returned): void {
  expect(result.ok).toBe(false);
  expect(result.problems.map((item) => item.code)).toEqual(["DESIGN_WRITE_COPY_UNSAFE"]);
  expect(result.problems[0]?.message).toContain(PLATFORM_MESSAGE);
}

/** Step 0's refusal: no agent call, no worktree folder, no branch. */
export async function expectNothingStarted(repo: DesignerRepo, fake: FakeClaude): Promise<void> {
  expect(await fake.calls()).toEqual([]);
  expect(await exists(repo.worktree)).toBe(false);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
  expect(await branches(repo.root)).not.toContain(DESIGNER_BRANCH);
}

/** The main checkout's files at `paths` read as `expected` (a path mapped to null must not exist). */
export async function expectFiles(root: string, expected: Readonly<Record<string, string | null>>): Promise<void> {
  for (const [path, text] of Object.entries(expected)) {
    if (text === null) expect(await exists(join(root, path)), path).toBe(false);
    else expect(await readFile(join(root, path), "utf8"), path).toBe(text);
  }
}

export { branches, exists, recordedProblems };
