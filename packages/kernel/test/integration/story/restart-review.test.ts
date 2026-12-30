import { readFile } from "node:fs/promises";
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
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
} from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };

function line(step: string): RegExp {
  return new RegExp(`^${step} ${TARGET}: done`, "m");
}

describe("REQ-039/S-1 fx story run after a hand restart", () => {
  it("REQ-039/S-1/AC-2 a story restarted by hand after its fix round is reviewed again and lands", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const finding = {
        title: "Double is not a whole number",
        severity: "high",
        criterion: `${TARGET}/AC-1`,
        proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "expected 3, got 2.5" },
        class: "fix",
      };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_red" });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_fixed" });
      await git(["worktree", "remove", "--force", join(repo.worktrees, "REQ-010-S-1")], repo.root);
      await git(["branch", "-D", "fx/REQ-010/S-1"], repo.root);
      const before = await readFile(join(repo.root, STEPS), "utf8");

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      for (const step of ["start", "red", "green", "review", "land"]) expect(result.stdout).toMatch(line(step));
      expect(await fake.prompts()).toHaveLength(3);
      expect(result.stdout + result.stderr).not.toContain("STORY_BRANCH_MOVED");

      const after = await readFile(join(repo.root, STEPS), "utf8");
      expect(after.startsWith(before)).toBe(true);
      const mine = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET).map((row) => row["step"]);
      const starts = mine.flatMap((step, index) => (step === "started" ? [index] : []));
      expect(starts).toHaveLength(2);
      expect(mine.slice(starts[1])).toEqual(["started", "committing", "red", "committing", "green", "review", "landed"]);
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
    }, REVIEW_ON);
  });
});
