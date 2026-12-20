import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, PROJECT_FILES, STEPS, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const AC1 = `${TARGET}/AC-1`;
const ROUND_TEST_FILE = "packages/kernel/test/unit/math-round.test.ts";
const HOST_FILE = "packages/kernel/test/integration/host/person-probe.test.ts";
const HOST_TEST = ['import { expect, it } from "vitest";', 'it("REQ-010/S-1/AC-1 person probe", () => { expect(1 + 1).toBe(2); });', ""].join("\n");

/** Names AC-1 and fails on the green code: one more AC-1 test than a budget of 1 allows. */
const ROUND_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles one into three", () => { expect(double(1)).toBe(3); });',
  "",
].join("\n");

const STORY_BUDGET_ONE = {
  [STORY]: (PROJECT_FILES[STORY] ?? "").replace("rules: [TST-001]", "test_budget: { max_tests_per_ac: 1 }\nrules: [TST-001]"),
};

describe("REQ-049/S-3 a round stopped by a full budget with a host title records the person route", () => {
  it("REQ-049/S-3/AC-3 the review_red_failed defect holds FIX_BUDGET_FULL with the host title count and --new-review", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "One does not double", severity: "medium", criterion: AC1, proof: { command: "exit 1", output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await mkdir(dirname(join(worktree, HOST_FILE)), { recursive: true });
      await writeFile(join(worktree, HOST_FILE), HOST_TEST);
      await git(["add", "--", HOST_FILE], worktree);
      await git(["commit", "-q", "-m", "test: person probe"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [ROUND_TEST_FILE]: ROUND_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
      const problems = (last?.["problems"] ?? []) as readonly { code: string; message: string }[];
      const full = problems.find((problem) => problem.code === "FIX_BUDGET_FULL" && problem.message.startsWith(`${AC1} `));
      expect(full?.message).toContain("title(s) in host tests");
      expect(full?.message).toContain("--new-review");
    }, STORY_BUDGET_ONE);
  });
});
