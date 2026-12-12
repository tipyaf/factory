import { readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { readProfileChecks } from "../../../src/story/green.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withoutTestChecks,
  withStoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PROFILE = ".factory/profiles/node-ts.yaml";
const STORY_BRANCH = "fx/REQ-010/S-1";
const FAILING_CHECK = `test_checks: [{ id: TST-003, check: "echo 'focused or skipped test: x.test.ts:1'; exit 1" }]\n`;
const AC1 = `${TARGET}/AC-1`;
const ROUND_TEST_FILE = "packages/kernel/test/unit/math-round.test.ts";

/** Names AC-1 and fails on the green code. */
const ROUND_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles one into three", () => { expect(double(1)).toBe(3); });',
  "",
].join("\n");

async function factoryProfile(): Promise<string> {
  return withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8"));
}

async function profileWith(testChecks: string): Promise<Record<string, string>> {
  return { [PROFILE]: `${(await factoryProfile()).trimEnd()}\n${testChecks}` };
}

async function red(root: string): Promise<{ code: number; output: string; prompts: string[] }> {
  const fake = await fakeClaude(join(root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
  const start = await fx(["story", "start", TARGET], root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts() };
}

async function lastSubject(root: string): Promise<string> {
  return git(["log", "-1", "--format=%s", STORY_BRANCH], root);
}

describe("REQ-020/S-2 the red gates run the profile's test checks", () => {
  it("REQ-020/S-2/AC-2 a failing test check refuses the red and ends in a red_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root);
      expect(result.code, result.output).toBe(1);
      expect(await lastSubject(repo.root)).not.toBe("test(REQ-010/S-1): red");
      expect(result.prompts.length).toBeGreaterThanOrEqual(2);
      expect(result.prompts[0]).not.toContain("RED_TEST_CHECK");
      expect(result.prompts[1]).toContain("RED_TEST_CHECK");
      expect(result.prompts[1]).toContain("TST-003 fails: focused or skipped test: x.test.ts:1");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: TARGET });
      expect(JSON.stringify(steps.at(-1))).toContain("RED_TEST_CHECK");
    }, await profileWith(FAILING_CHECK));
  });

  it("REQ-020/S-2/AC-2 a passing test check, run in the story's worktree after the test author, lets the red commit", async () => {
    const marker = join(tmpdir(), `fx-test-check-${String(process.pid)}-${String(Date.now())}`);
    const check = `test_checks: [{ id: TST-003, check: "test -f ${RED_TEST_FILE} && pwd > ${marker}" }]\n`;
    try {
      await withStoryRepo(async (repo) => {
        const result = await red(repo.root);
        expect(result.code, result.output).toBe(0);
        expect(result.prompts).toHaveLength(1);
        expect(await lastSubject(repo.root)).toBe("test(REQ-010/S-1): red");
        const ran = await readFile(marker, "utf8").catch(() => "");
        expect(ran.trim() === "" ? "check did not run" : await realpath(ran.trim())).toBe(await realpath(join(repo.worktrees, "REQ-010-S-1")));
      }, await profileWith(check));
    } finally {
      await rm(marker, { force: true });
    }
  });

  it("REQ-020/S-2/AC-3 a failing test check refuses the fix round's tests and ends in a review_red_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "One does not double", severity: "medium", criterion: AC1, proof: { command: "exit 1", output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await writeFile(join(repo.root, PROFILE), (await profileWith(FAILING_CHECK))[PROFILE] ?? "");
      await git(["commit", "-q", "-am", "test checks"], repo.root);
      const before = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [ROUND_TEST_FILE]: ROUND_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const prompts = await fake.prompts();
      expect(prompts.length).toBeGreaterThanOrEqual(2);
      expect(prompts[1]).toContain("RED_TEST_CHECK");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
      expect(JSON.stringify(steps.at(-1))).toContain("RED_TEST_CHECK");
      expect(steps.some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
    });
  });

  it("REQ-020/S-2/AC-4 the factory's profile runs check-tests at red", async () => {
    const text = await readFile(join(repoRoot, PROFILE), "utf8");
    expect(readProfileChecks(parse(text)).testChecks).toEqual([{ id: "TST-003", check: "node scripts/check-tests.ts" }]);
  });
});
