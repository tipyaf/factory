import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, greenDone, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const REASON = "AC-1 amended after the review";

describe("REQ-036/S-1 fx story retry with the cause spec", () => {
  it("REQ-036/S-1/AC-4 supersedes the review, and the run reviews the story again and lands it", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const review = {
        at: new Date().toISOString(),
        level: "L0",
        target: TARGET,
        step: "review",
        findings: [
          {
            title: "Double is not a whole number",
            severity: "high",
            criterion: `${TARGET}/AC-1`,
            proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "expected 3, got 2.5" },
            class: "fix",
          },
        ],
      };
      await appendLine(repo.root, STEPS, review);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const before = await readFile(join(repo.root, STEPS), "utf8");

      const retry = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      expect(retry.stdout).toContain(`retry ${TARGET}: done (defect cleared, review superseded)`);
      const after = await readFile(join(repo.root, STEPS), "utf8");
      expect(after.startsWith(before)).toBe(true);
      const added = after.slice(before.length).split("\n").filter((row) => row !== "");
      expect(added).toHaveLength(1);
      const superseded = JSON.parse(added[0] ?? "{}") as Record<string, unknown>;
      expect(superseded).toMatchObject({ target: TARGET, step: "review_superseded", source: "retry", reason: REASON });
      expect(superseded["reviewAt"]).toBe(review.at);

      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(`${TARGET}: next step review`);

      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`review ${TARGET}: done (0 findings)`);
      expect(result.stdout).toContain(`fix ${TARGET}: done (FIX_NOTHING: ${TARGET} has no fix finding to fix)`);
      expect(result.stdout).toContain(`land ${TARGET}: done`);
      expect(await fake.prompts()).toHaveLength(1);

      const steps = await jsonLines(repo.root, STEPS);
      const first = steps.findIndex((row) => row["step"] === "review" && row["target"] === TARGET);
      expect(steps[first]).toEqual(review);
      const second = steps.slice(first + 1).find((row) => row["step"] === "review" && row["target"] === TARGET);
      expect(second).toBeDefined();
      expect((second?.["findings"] as unknown[] | undefined) ?? []).toEqual([]);
    }, REVIEW_ON);
  });

  it("REQ-036/S-1/AC-4 reviews the story's committed diff, not what a stuck fix round left uncommitted, and lands it", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Double is not a whole number", severity: "high", criterion: `${TARGET}/AC-1`, proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "x" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      // what a stuck fix-round developer leaves behind in the story worktree
      await writeFile(join(worktree, MATH_FILE), `${MATH_GOOD}export const LEFTOVER_OF_STUCK_DEVELOPER = 1;\n`);

      const retry = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);

      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).not.toContain("LEFTOVER_OF_STUCK_DEVELOPER");
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`land ${TARGET}: done`);
    }, REVIEW_ON);
  });
});
