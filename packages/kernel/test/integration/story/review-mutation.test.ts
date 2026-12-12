import { access } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, greenDone, jsonLines, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const REVIEW_FILE = ".fx/review.yaml";

function review(marker: string): string {
  return [
    "format: 1",
    "findings:",
    "  - title: A mutant survives in double",
    "    severity: medium",
    "    criterion: REQ-010/S-1/AC-1",
    "    proof:",
    `      command: "touch '${marker}' && pnpm mutation"`,
    "      output: 1 survived",
    "",
  ].join("\n");
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("REQ-016/S-1 the review step and mutation proofs", () => {
  it("REQ-016/S-1/AC-1 classes a proof running the profile's mutation command advisory without replaying it", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const marker = join(repo.root, "..", "mutation-replayed");
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: review(marker) } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const steps = await jsonLines(repo.root, STEPS);
      const record = steps.at(-1);
      expect(record).toMatchObject({ step: "review", target: TARGET });
      const findings = record?.["findings"] as Record<string, unknown>[];
      expect(findings.map((finding) => finding["class"])).toEqual(["advisory"]);
      expect(await exists(marker)).toBe(false);
    });
  });
});
