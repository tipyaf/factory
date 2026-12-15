import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const FIX_TEST_FILE = "packages/kernel/test/unit/math-fix.test.ts";

/** Names AC-1 and fails on MATH_GOOD: double rounds to an integer only after the fix. */
const FAILING_FIX_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles to a whole number", () => { expect(double(1.25)).toBe(3); });',
  "",
].join("\n");

const MATH_FIXED =
  "export function double(n: number): number { return Math.round(n * 2); }\nexport function half(n: number): number { return n / 2; }\n";

/** Passes the round's test and the red tests, but has no `Math.round`. */
const MATH_CEIL = `export function double(n: number): number { return Math.ceil(n * 2); }\n${MATH_GOOD.split("\n")[1] ?? ""}\n`;

const ROUND_COMMENT = "// checked by the review round";

const AUTHOR_RUN = { write: { [FIX_TEST_FILE]: FAILING_FIX_TEST, [RED_TEST_FILE]: `${ROUND_COMMENT}\n${RED_TEST}` } };

/** Reads the story worktree by its absolute paths: line 1 of the red test file and the math file. */
function absoluteProof(worktree: string): string {
  return `sed -n 1p '${join(worktree, RED_TEST_FILE)}' | grep -q '^import' && grep -q Math.round '${join(worktree, MATH_FILE)}'`;
}

/** The marker is built by printf, so it is in what the proof writes, not in its command. */
const MARKED_PROOF = `printf 'proof-said-%s\\n' REQ-040 >&2; grep -q Math.round ${MATH_FILE}`;

async function reviewed(repo: StoryRepo, proof: (worktree: string) => string): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = {
    title: "Double is not a whole number",
    severity: "high",
    criterion: `${TARGET}/AC-1`,
    proof: { command: proof(worktree), output: "expected 3, got 2.5" },
    class: "fix",
  };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

async function worktreePaths(root: string): Promise<string[]> {
  return (await git(["worktree", "list", "--porcelain"], root)).split("\n").filter((line) => line.startsWith("worktree "));
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

describe("REQ-040/S-1 the fix round replays a proof on the replay worktree and a stuck defect keeps the output", () => {
  it("REQ-040/S-1/AC-1 replays a proof that names the story worktree by its absolute path on the replay worktree", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo, absoluteProof);
      expect(worktree).toBe(join(repo.worktrees, "REQ-010-S-1"));
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [AUTHOR_RUN, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const subjects = (await git(["log", "-2", "--format=%s"], worktree)).split("\n");
      expect(subjects).toEqual([`feat(${TARGET}): review fix`, `test(${TARGET}): review`]);
      expect((await targetSteps(repo)).at(-1)?.["step"]).toBe("review_fixed");
      const pathsAfter = await worktreePaths(repo.root);
      expect(pathsAfter.some((line) => line.endsWith(".proofs"))).toBe(false);
    });
  });

  it("REQ-040/S-1/AC-3 keeps the tail of the proof's output in a stuck defect", async () => {
    await withStoryRepo(async (repo) => {
      await reviewed(repo, () => MARKED_PROOF);
      const developer = { write: { [MATH_FILE]: MATH_CEIL } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [AUTHOR_RUN, developer, developer, developer]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const last = (await targetSteps(repo)).at(-1);
      expect(last?.["step"]).toBe("defect");
      expect(last?.["kind"]).toBe("stuck");
      const problems = (last?.["problems"] ?? []) as { code?: string; message?: string }[];
      const failed = problems.filter((problem) => problem.code === "GREEN_CHECK_FAILED");
      expect(failed.some((problem) => (problem.message ?? "").includes("review proofs fails"))).toBe(true);
      const output = last?.["output"];
      expect(typeof output).toBe("string");
      const text = String(output);
      expect(text.length).toBeLessThanOrEqual(4000);
      expect(text).toContain("PROOF_STILL_FAILS");
      expect(text).toContain("proof-said-REQ-040");
    });
  });
});
