import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import {
  appendLine,
  fakeClaude,
  FIXTURES,
  fx,
  git,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  withoutTestChecks,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const INTEGRATION = "fx/REQ-010/integration";
const PROFILE = join(repoRoot, ".factory", "profiles", "node-ts.yaml");
const ROUND_BRANCH_1 = "fx/REQ-010/S-1-acceptance";
const USAGE_LIMIT_OUTPUT = join(FIXTURES, "usage-limit-2.1.307.jsonl");

const MATH_BAD = "export function double(n: number): number { return n * 3; }\nexport function half(n: number): number { return n / 2; }\n";

const SQUARE_TEST_FILE = "packages/kernel/test/unit/square.test.ts";
const SQUARE_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });',
  "",
].join("\n");
const SQUARE_FILE = "packages/kernel/src/square.ts";
const SQUARE_GOOD = "export function square(n: number): number { return n * n; }\n";
const SQUARE_BAD = "export function square(n: number): number { return n * n + 1; }\n";

const PASSING = { [MATH_FILE]: MATH_GOOD, [RED_TEST_FILE]: RED_TEST, [SQUARE_FILE]: SQUARE_GOOD, [SQUARE_TEST_FILE]: SQUARE_TEST };
const MATH_BROKEN = { ...PASSING, [MATH_FILE]: MATH_BAD };
const BOTH_BROKEN = { ...PASSING, [MATH_FILE]: MATH_BAD, [SQUARE_FILE]: SQUARE_BAD };
const BOTH = ["REQ-010/S-1", "REQ-010/S-2"];

/** The factory's profile without its test and request checks, as in `request-check.test.ts`. */
async function fixtureProfile(): Promise<string> {
  const kept: string[] = [];
  let dropping = false;
  for (const line of withoutTestChecks(await readFile(PROFILE, "utf8")).split("\n")) {
    if (line.startsWith("request_checks:")) dropping = true;
    else if (dropping && !/^\s/.test(line)) dropping = false;
    if (!dropping) kept.push(line);
  }
  return kept.join("\n");
}

/** Commits `files` on a new integration branch of REQ-010, records both stories landed and returns the tip. */
async function integrate(repo: StoryRepo, files: Readonly<Record<string, string>>): Promise<string> {
  const build = join(repo.root, "..", "build");
  await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(build, path)), { recursive: true });
    await writeFile(join(build, path), text);
  }
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "land(REQ-010)"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  for (const target of BOTH) await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "landed" });
  return git(["rev-parse", INTEGRATION], repo.root);
}

/** Runs the real request check, which must fail. */
async function failedCheck(repo: StoryRepo): Promise<void> {
  const result = await fx(["request", "check", "REQ-010"], repo.root);
  if (result.code !== 1) throw new Error(`the request check did not fail: ${result.stdout}${result.stderr}`);
}

/** Appends a request_checked record at `head` by hand. */
async function recordCheck(repo: StoryRepo, head: string, result: "pass" | "fail", attributed?: Readonly<Record<string, readonly string[]>>): Promise<void> {
  const failing = attributed === undefined ? {} : { attributed, unattributed: [] };
  await appendLine(repo.root, STEPS, {
    at: "2026-12-07T11:00:00.000Z",
    level: "L0",
    target: "REQ-010",
    step: "request_checked",
    head,
    result,
    checks: [{ name: "unit tests", ok: result === "pass" }],
    ...failing,
  });
}

function lines(text: string): string[] {
  return text.split("\n");
}

async function stepsText(root: string): Promise<string> {
  return readFile(join(root, STEPS), "utf8").catch(() => "");
}

async function fixRecords(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "acceptance_fix");
}

function problemCodes(record: Record<string, unknown> | undefined): string[] {
  return ((record?.["problems"] ?? []) as { code: string }[]).map((problem) => problem.code);
}

async function tip(repo: StoryRepo): Promise<string> {
  return git(["rev-parse", INTEGRATION], repo.root);
}

/** The branches and worktrees a round could leave behind. */
async function leftovers(repo: StoryRepo): Promise<string[]> {
  const branches = await git(["branch", "--list", "fx/REQ-010/*-acceptance"], repo.root);
  const left = branches === "" ? [] : lines(branches).map((line) => line.trim());
  for (const id of ["S-1", "S-2"]) {
    const worktree = join(repo.worktrees, `REQ-010-${id}-acceptance`);
    if (await exists(worktree)) left.push(worktree);
  }
  return left;
}

/** The new commits of the integration branch since `from`, oldest first, as `<sha> <parents...>`. */
async function newCommits(repo: StoryRepo, from: string): Promise<string[][]> {
  const text = await git(["rev-list", "--reverse", "--parents", `${from}..${INTEGRATION}`], repo.root);
  return text === "" ? [] : lines(text).map((line) => line.split(" "));
}

async function subject(repo: StoryRepo, commit: string): Promise<string> {
  return git(["log", "-1", "--format=%s", commit], repo.root);
}

async function changedFiles(repo: StoryRepo, from: string, to: string): Promise<string[]> {
  return lines(await git(["diff", "--name-only", from, to], repo.root)).filter((line) => line !== "");
}

/** A project whose integration tip fails `REQ-010/S-1/AC-1 doubles`, with the failed check of `fx request check`. */
async function brokenMath(repo: StoryRepo, runs: readonly FakeRun[]): Promise<{ head: string; fake: Awaited<ReturnType<typeof fakeClaude>> }> {
  await integrate(repo, MATH_BROKEN);
  await failedCheck(repo);
  const head = await tip(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), runs);
  return { head, fake };
}

describe("REQ-027/S-5 fx request fix refuses", () => {
  it("REQ-027/S-5/AC-3 a request whose check passed is refused, no agent runs and nothing is recorded", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const head = await integrate(repo, PASSING);
      await recordCheck(repo, head, "pass");
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const before = await stepsText(repo.root);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REQUEST_NOT_FAILED");
      const json = await fx(["request", "fix", "REQ-010", "--json"], repo.root, fake.env);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      const report = JSON.parse(json.stdout) as { request: unknown; rounds: unknown[]; problems: { code: string }[] };
      expect(report.request).toBe("REQ-010");
      expect(report.rounds).toEqual([]);
      expect(report.problems.map((problem) => problem.code)).toEqual(["REQUEST_NOT_FAILED"]);
      expect(await fake.prompts()).toEqual([]);
      expect(await git(["branch", "--list", ROUND_BRANCH_1], repo.root)).toBe("");
      expect(await stepsText(repo.root)).toBe(before);
      expect(await tip(repo)).toBe(head);
    }, files);
  });
});

describe("REQ-027/S-5 one fix round of a story", () => {
  it("REQ-027/S-5/AC-4 the failing test is fixed by one commit landed on the integration branch", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: fixed");
      const commits = await newCommits(repo, head);
      expect(commits).toHaveLength(1);
      const [commit, ...parents] = commits[0] ?? [];
      expect(parents).toEqual([head]);
      expect(await subject(repo, commit ?? "")).toBe("fix(REQ-010/S-1): acceptance");
      expect(await changedFiles(repo, head, commit ?? "")).toEqual([MATH_FILE]);
      const records = await fixRecords(repo.root);
      expect(records).toHaveLength(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "pass", head: commit });
      const prompts = await fake.prompts();
      expect(prompts.length).toBeGreaterThan(0);
      expect(prompts[0]).toContain("REQ-010/S-1");
      expect(prompts[0]).toContain("REQ-010/S-1/AC-1 doubles");
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-4 a developer that switches the round's worktree to another branch is not landed", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ git: [["switch", "-q", "-c", "evil"]], write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout).some((line) => line.startsWith("REQ-010/S-1: not fixed")), result.stdout).toBe(true);
      expect(await tip(repo)).toBe(head);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "fail", head });
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-5 a developer that fixes nothing fails the round and leaves the integration branch alone", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{}]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout).some((line) => line.startsWith("REQ-010/S-1: not fixed")), result.stdout).toBe(true);
      expect(await fake.prompts()).toHaveLength(3);
      expect(await tip(repo)).toBe(head);
      expect(await fixRecords(repo.root)).toHaveLength(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "fail", head });
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-6 a developer that rewrites the story's test fails the round with TEST_CHANGED", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    const rewritten = RED_TEST.replace("toBe(4)", "toBe(6)");
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ write: { [RED_TEST_FILE]: rewritten, [MATH_FILE]: MATH_BAD }, force: true }]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "fail" });
      const problems = (last?.["problems"] ?? []) as { code: string }[];
      const changed = problems.filter((problem) => problem.code === "TEST_CHANGED");
      expect(changed.length, JSON.stringify(problems)).toBeGreaterThan(0);
      expect(JSON.stringify(changed)).toContain(RED_TEST_FILE);
      expect(await tip(repo)).toBe(head);
    }, files);
  });

  it("REQ-027/S-5/AC-7 a story whose round failed has no second round", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { fake } = await brokenMath(repo, [{}]);
      const first = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      const calls = (await fake.prompts()).length;
      const before = await stepsText(repo.root);
      const second = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(second.code, second.stdout + second.stderr).toBe(1);
      expect(second.stdout + second.stderr).toContain("FIX_ROUND_USED");
      expect(await fake.prompts()).toHaveLength(calls);
      expect(await stepsText(repo.root)).toBe(before);
    }, files);
  });

  it("REQ-027/S-5/AC-7 a usage-limit refusal pauses the story and does not use its round", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ output: USAGE_LIMIT_OUTPUT, exit: 1 }]);
      const first = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      expect(first.stdout + first.stderr).toContain("USAGE_LIMIT");
      expect(await fixRecords(repo.root)).toEqual([]);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "paused", target: "REQ-010/S-1" });
      expect(await tip(repo)).toBe(head);
      expect(await leftovers(repo)).toEqual([]);
      const good = await fakeClaude(join(repo.root, "..", "fake-dev-2"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const second = await fx(["request", "fix", "REQ-010"], repo.root, good.env);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      expect(lines(second.stdout)).toContain("REQ-010/S-1: fixed");
      expect((await good.prompts()).length).toBeGreaterThan(0);
      const records = await fixRecords(repo.root);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ target: "REQ-010/S-1", result: "pass" });
    }, files);
  });

  it("REQ-027/S-5/AC-7 a second fx request fix started during a round gives the story no second round", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { fake } = await brokenMath(repo, [{ git: [["-c", "alias.wait=!sleep 8", "wait"]], write: { [MATH_FILE]: MATH_GOOD } }]);
      const running = fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      // No limit of duration (ADR-0076): the wait ends with the first prompt, or with the first run.
      const runEnded = running.then(() => true, () => true);
      const soon = () => new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false); }, 100); });
      while ((await fake.prompts()).length === 0 && !(await Promise.race([runEnded, soon()]))) continue;
      const second = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      const first = await running;
      expect(first.code, first.stdout + first.stderr).toBe(0);
      expect(lines(first.stdout)).toContain("REQ-010/S-1: fixed");
      expect(second.code, second.stdout + second.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      const records = await fixRecords(repo.root);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ target: "REQ-010/S-1", result: "pass" });
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-8 a story whose tests pass at the tip uses its round with FIX_NOTHING and runs no agent", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const head = await integrate(repo, PASSING);
      await recordCheck(repo, head, "fail", { "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] });
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const first = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      expect(lines(first.stdout)).toContain("REQ-010/S-1: not fixed (FIX_NOTHING)");
      expect(await fake.prompts()).toEqual([]);
      expect(await tip(repo)).toBe(head);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "fail", head });
      expect(problemCodes(last)).toEqual(["FIX_NOTHING"]);
      expect(await leftovers(repo)).toEqual([]);
      const before = await stepsText(repo.root);
      const second = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(second.code, second.stdout + second.stderr).toBe(1);
      expect(second.stdout + second.stderr).toContain("FIX_ROUND_USED");
      expect(await stepsText(repo.root)).toBe(before);
    }, files);
  });
});

describe("REQ-027/S-5 the rounds of several stories", () => {
  it("REQ-027/S-5/AC-9 the second story's round is cut from the first one's fix", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, BOTH_BROKEN);
      await failedCheck(repo);
      const head = await tip(repo);
      const log = join(repo.root, "..", "s2-log.txt");
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [
        { write: { [MATH_FILE]: MATH_GOOD } },
        { git: [["log", "--format=%s", `--output=${log}`]], write: { [SQUARE_FILE]: SQUARE_GOOD } },
      ]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const out = lines(result.stdout);
      expect(out).toContain("REQ-010/S-1: fixed");
      expect(out).toContain("REQ-010/S-2: fixed");
      expect(out.indexOf("REQ-010/S-1: fixed")).toBeLessThan(out.indexOf("REQ-010/S-2: fixed"));
      const commits = await newCommits(repo, head);
      expect(commits).toHaveLength(2);
      const [first, second] = commits;
      expect(first?.slice(1)).toEqual([head]);
      expect(second?.slice(1)).toEqual([first?.[0]]);
      expect(await subject(repo, first?.[0] ?? "")).toBe("fix(REQ-010/S-1): acceptance");
      expect(await subject(repo, second?.[0] ?? "")).toBe("fix(REQ-010/S-2): acceptance");
      const records = (await jsonLines(repo.root, STEPS)).slice(-2);
      expect(records[0]).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "pass" });
      expect(records[1]).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-2", result: "pass", head: await tip(repo) });
      expect(lines(await readFile(log, "utf8"))[0]).toBe("fix(REQ-010/S-1): acceptance");
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-10 a failed second round keeps the first one's fix", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, BOTH_BROKEN);
      await failedCheck(repo);
      const head = await tip(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_GOOD } }, {}]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const out = lines(result.stdout);
      const fixedAt = out.indexOf("REQ-010/S-1: fixed");
      const notFixedAt = out.findIndex((line) => line.startsWith("REQ-010/S-2: not fixed"));
      expect(fixedAt, result.stdout).toBeGreaterThanOrEqual(0);
      expect(notFixedAt, result.stdout).toBeGreaterThan(fixedAt);
      const commits = await newCommits(repo, head);
      expect(commits).toHaveLength(1);
      const s1 = commits[0]?.[0] ?? "";
      expect(await subject(repo, s1)).toBe("fix(REQ-010/S-1): acceptance");
      expect(await tip(repo)).toBe(s1);
      const records = (await jsonLines(repo.root, STEPS)).slice(-2);
      expect(records[0]).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "pass", head: s1 });
      expect(records[1]).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-2", result: "fail", head: s1 });
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });
});

describe("REQ-027/S-5 rounds left behind or overtaken", () => {
  it("REQ-027/S-5/AC-11 a branch and a worktree left by a crashed round are removed and the round runs again", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    const other = "packages/kernel/src/other.ts";
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const stale = join(repo.worktrees, "REQ-010-S-1-acceptance");
      await git(["worktree", "add", "-q", "-b", ROUND_BRANCH_1, stale, INTEGRATION], repo.root);
      await writeFile(join(stale, other), "export const other = 1;\n");
      await git(["add", "-A"], stale);
      await git(["commit", "-q", "-m", "half a round"], stale);
      await writeFile(join(stale, "packages/kernel/src/uncommitted.ts"), "export const left = 1;\n");
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: fixed");
      const commits = await newCommits(repo, head);
      expect(commits).toHaveLength(1);
      const commit = commits[0]?.[0] ?? "";
      expect(await changedFiles(repo, head, commit)).toEqual([MATH_FILE]);
      expect(await git(["ls-tree", "--name-only", commit, other], repo.root)).toBe("");
      expect(await fixRecords(repo.root)).toHaveLength(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "pass", head: commit });
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-11 a locked worktree left by a crashed round is removed and the round runs again", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const stale = join(repo.worktrees, "REQ-010-S-1-acceptance");
      await git(["worktree", "add", "-q", "--lock", "-b", ROUND_BRANCH_1, stale, INTEGRATION], repo.root);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: fixed");
      const commits = await newCommits(repo, head);
      expect(commits).toHaveLength(1);
      expect(await changedFiles(repo, head, commits[0]?.[0] ?? "")).toEqual([MATH_FILE]);
      expect(await fixRecords(repo.root)).toHaveLength(1);
      expect(await leftovers(repo)).toEqual([]);
    }, files);
  });

  it("REQ-027/S-5/AC-12 an integration branch moved during the round is not overwritten", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const head = await integrate(repo, MATH_BROKEN);
      await failedCheck(repo);
      const moved = await git(["commit-tree", `${head}^{tree}`, "-p", head, "-m", "another run"], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [
        { git: [["update-ref", `refs/heads/${INTEGRATION}`, moved]], write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: not fixed (TIP_MOVED)");
      expect(await tip(repo)).toBe(moved);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "fail", head: moved });
      expect(problemCodes(last)).toContain("TIP_MOVED");
    }, files);
  });
});

describe("REQ-034/S-4 the failed check is found below the state-only commit of the check", () => {
  it("REQ-034/S-4/AC-2 fx request fix starts its round from the check's state commit and lands the fix on top of it", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const tested = await integrate(repo, MATH_BROKEN);
      await failedCheck(repo);
      const head = await tip(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      expect(await git(["rev-parse", `${head}^`], repo.root)).toBe(tested);
      expect((await changedFiles(repo, tested, head)).filter((file) => !file.startsWith(".factory/state/"))).toEqual([]);
      const checked = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "request_checked");
      expect(checked.at(-1)).toMatchObject({ result: "fail", head: tested });
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: fixed");
      const commits = await newCommits(repo, head);
      expect(commits).toHaveLength(1);
      expect(commits[0]?.slice(1)).toEqual([head]);
      expect(await subject(repo, commits[0]?.[0] ?? "")).toBe("fix(REQ-010/S-1): acceptance");
    }, files);
  });

  it("REQ-034/S-4/AC-2 fx request accept finds its first check below the state commit and fixes the story on top of it", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const tested = await integrate(repo, MATH_BROKEN);
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: fixed");
      const fixes = await fixRecords(repo.root);
      expect(fixes).toHaveLength(1);
      expect(fixes[0]).toMatchObject({ target: "REQ-010/S-1", result: "pass" });
      const fix = String(fixes[0]?.["head"]);
      expect(await subject(repo, fix)).toBe("fix(REQ-010/S-1): acceptance");
      const start = await git(["rev-parse", `${fix}^`], repo.root);
      expect(await git(["rev-parse", `${start}^`], repo.root)).toBe(tested);
      expect((await changedFiles(repo, tested, start)).filter((file) => !file.startsWith(".factory/state/"))).toEqual([]);
    }, files);
  });
});

describe("REQ-034/S-4 a real commit on top of the failed check keeps the refusal", () => {
  it("REQ-034/S-4/AC-3 a second fx request fix after the round's fix, or a fix after a real commit by hand, is refused with REQUEST_NOT_FAILED", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const { fake } = await brokenMath(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const first = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(0);
      const fixed = await tip(repo);
      expect(await subject(repo, fixed)).toBe("fix(REQ-010/S-1): acceptance");
      const second = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(second.code, second.stdout + second.stderr).toBe(1);
      expect(second.stdout + second.stderr).toContain("REQUEST_NOT_FAILED");
      expect(second.stdout + second.stderr).toContain(`at the tip ${fixed.slice(0, 7)} `);
      expect(await tip(repo)).toBe(fixed);
    }, files);
    await withStoryRepo(async (repo) => {
      const { head, fake } = await brokenMath(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const build = join(repo.root, "..", "by-hand");
      await git(["worktree", "add", "-q", build, INTEGRATION], repo.root);
      await writeFile(join(build, "notes.txt"), "a note\n");
      await git(["add", "-A"], build);
      await git(["commit", "-q", "-m", "by hand"], build);
      await git(["worktree", "remove", "--force", build], repo.root);
      const real = await tip(repo);
      expect(await git(["rev-parse", `${real}^`], repo.root)).toBe(head);
      const before = await stepsText(repo.root);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REQUEST_NOT_FAILED");
      expect(result.stdout + result.stderr).toContain(`at the tip ${real.slice(0, 7)} `);
      expect(await fake.prompts()).toEqual([]);
      expect(await stepsText(repo.root)).toBe(before);
      expect(await tip(repo)).toBe(real);
    }, files);
  });
});
