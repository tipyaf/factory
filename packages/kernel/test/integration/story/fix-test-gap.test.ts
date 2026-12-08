import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };

const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";

/** Names AC-1 and already passes on MATH_GOOD: it covers a case the red missed. */
const GAP_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });',
  "",
].join("\n");

/** A test-gap finding: its proof fails until the gap test exists. */
async function reviewed(repo: StoryRepo, command = `test -f ${GAP_TEST_FILE}`): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command, output: "" }, class: "fix" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

describe("fix round on a test gap", () => {
  it("closes the review with the tests alone once the proof succeeds", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, `test -f ${GAP_TEST_FILE} && echo replayed > proof-leftover.txt`);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect((await fake.prompts())[0]).toContain("Only for a test gap");
      expect(await git(["log", "-1", "--format=%s", "--name-only"], worktree)).toBe(`test(${TARGET}): review\n\n${GAP_TEST_FILE}`);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      const names = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET).map((record) => record["step"]);
      expect(names.slice(-3)).toEqual(["review_red", "discard", "review_fixed"]);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain("next step land");
    });
  });

  it("stops with a defect when the proof still fails after the tests", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, "exit 4");
      const before = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("PROOF_STILL_FAILS");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
      expect(JSON.stringify(steps.at(-1))).toContain("exits with 4");
      expect(steps.some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
    });
  });

  it("lands a reviewed story whose review was closed by tests alone", async () => {
    await withStoryRepo(async (repo) => {
      const review = ["format: 1", "findings:", "  - title: Negative numbers are not tested", "    severity: low", `    criterion: ${TARGET}/AC-1`, "    proof:", `      command: test -f ${GAP_TEST_FILE}`, "      output: no test", ""].join("\n");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": review } },
        { write: { [GAP_TEST_FILE]: GAP_TEST } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(4);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/integration^"], repo.root)).toBe(`land(${TARGET})`);
      const checklist = parse(await readFile(join(repo.root, REQ, "checklists", "build-S-1.yaml"), "utf8")) as { items: { id: string; state: string }[] };
      expect(checklist.items.every((item) => item.state === "covered")).toBe(true);
    }, REVIEW_ON);
  });
});
