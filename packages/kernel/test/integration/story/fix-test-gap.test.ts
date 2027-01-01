import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  REQ,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";
/** The gap's proof reads the committed tests, so it succeeds only once the round's tests are committed. */
const GAP_PROOF = `git cat-file -e HEAD:${GAP_TEST_FILE}`;
const BUG_PROOF = `grep -q Math.round ${MATH_FILE}`;

/** Names AC-1 and already passes on MATH_GOOD: it covers a case the red missed. */
const GAP_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });',
  "",
].join("\n");
/** The red test file with one more AC-2 test, failing on MATH_GOOD: half rounds down only after the fix. */
const RED_TEST_PLUS = RED_TEST + 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';
const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.round(Math.floor(n / 2)); }\n";

function finding(title: string, criterion: string, command: string): Record<string, unknown> {
  return { title, severity: "medium", criterion: `${TARGET}/${criterion}`, proof: { command, output: "" }, class: "fix" };
}

async function reviewed(repo: StoryRepo, findings: readonly Record<string, unknown>[]): Promise<string> {
  const worktree = await greenDone(repo);
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings });
  return worktree;
}

async function targetSteps(repo: StoryRepo): Promise<unknown[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET).map((record) => record["step"]);
}

describe("fix round: tests and proofs (hotfixes after REQ-012/S-1 and S-4)", () => {
  it("REQ-024/S-4/AC-1 closes a gap-only round with the tests alone, once the committed tests make the proof succeed", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, [finding("Negative numbers are not tested", "AC-1", `${GAP_PROOF} && echo replayed > proof-leftover.txt`)]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect((await fake.prompts())[0]).toContain("Only for a test gap");
      expect(await git(["log", "-1", "--format=%s", "--name-only"], worktree)).toBe(`test(${TARGET}): review\n\n${GAP_TEST_FILE}`);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      const kept = await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1-step/"], repo.root);
      expect(await git(["show", `${kept}:proof-leftover.txt`], repo.root)).toBe("replayed");
      expect((await targetSteps(repo)).slice(-2)).toEqual(["review_red", "review_fixed"]);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("next step land");
    });
  });

  it("REQ-024/S-4/AC-2 judges only the new test of an edited test file, then the developer fixes the bug and its proof closes it", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, [finding("Half is not a whole number", "AC-2", BUG_PROOF)]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [RED_TEST_FILE]: RED_TEST_PLUS } }, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(2);
      expect((await git(["log", "-2", "--format=%s"], worktree)).split("\n")).toEqual([`feat(${TARGET}): review fix`, `test(${TARGET}): review`]);
      expect((await targetSteps(repo)).slice(-2)).toEqual(["review_red", "review_fixed"]);
    });
  });

  it("REQ-024/S-4/AC-3 closes a mixed round: the gap by its tests, the bug by the developer, each by its proof", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, [finding("Negative numbers are not tested", "AC-1", GAP_PROOF), finding("Half is not a whole number", "AC-2", BUG_PROOF)]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [
        { write: { [GAP_TEST_FILE]: GAP_TEST, [RED_TEST_FILE]: RED_TEST_PLUS } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [MATH_FILE]: MATH_FIXED } },
      ]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(3);
      expect(prompts[1]).toContain("Half is not a whole number");
      expect(prompts[1]).not.toContain("Negative numbers are not tested");
      expect((await git(["log", "-2", "--format=%s"], worktree)).split("\n")).toEqual([`feat(${TARGET}): review fix`, `test(${TARGET}): review`]);
      expect((await targetSteps(repo)).slice(-2)).toEqual(["review_red", "review_fixed"]);
    });
  });

  it("REQ-024/S-4/AC-4 takes back a failed round's commit and records it, so no stray commit lands", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, [finding("Negative numbers are not tested", "AC-1", "exit 4")]);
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
      const takenBack = steps.filter((record) => record["step"] === "discard" && JSON.stringify(record["paths"]) === JSON.stringify([GAP_TEST_FILE]));
      expect(takenBack).toHaveLength(2);
      expect(await git(["show", `${String(takenBack[0]?.["kept"])}:${GAP_TEST_FILE}`], repo.root)).toBe(GAP_TEST.trim());
      expect(steps.some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it("REQ-024/S-4/AC-5 lands a reviewed story whose review was closed by tests alone", async () => {
    await withStoryRepo(async (repo) => {
      const review = ["format: 1", "findings:", "  - title: Negative numbers are not tested", "    severity: low", `    criterion: ${TARGET}/AC-1`, "    proof:", `      command: ${GAP_PROOF}`, "      output: no test", ""].join("\n");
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
