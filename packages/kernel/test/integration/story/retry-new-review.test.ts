import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, greenDone, jsonLines, MATH_FILE, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const REASON = "the reviewer proof cannot be replayed";

describe("REQ-041/S-2 fx story retry --new-review", () => {
  it("REQ-041/S-2/AC-2 withdraws the review with the cause test, and the story is reviewed again", async () => {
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

      const retry = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "test", "--new-review"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const gate = (await jsonLines(repo.root, GATES)).filter((row) => row["target"] === TARGET).at(-1);
      expect(gate).toMatchObject({ target: TARGET, overridden: true });
      const last = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET).at(-1);
      expect(last).toMatchObject({ step: "review_superseded", source: "retry", reason: REASON });
      expect(last?.["reviewAt"]).toBe(review.at);

      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout + result.stderr).not.toContain("REVIEW_DONE");
      expect(await fake.prompts()).toHaveLength(1);
      const reviews = (await jsonLines(repo.root, STEPS)).filter((row) => row["step"] === "review" && row["target"] === TARGET);
      expect(reviews).toHaveLength(2);
      expect(reviews.at(-1)?.["findings"]).toEqual([]);
    });
  });
});
