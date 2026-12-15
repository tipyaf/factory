import { access } from "node:fs/promises";
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, greenDone, jsonLines, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("REQ-041/S-2 the reviewer's scratch", () => {
  it("REQ-041/S-2/AC-3 the review removes .fx/proofs from the story worktree", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [
        { write: { ".fx/review.yaml": "format: 1\nfindings: []\n", ".fx/proofs/scratch.test.ts": "export const scratch = 1;\n" } },
      ]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "review", target: TARGET });
      expect(await exists(join(worktree, ".fx", "proofs"))).toBe(false);
    });
  });

  it("REQ-041/S-2/AC-3 the root ESLint config ignores .fx and still lints the source", async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    expect(await eslint.isPathIgnored(".fx/proofs/scratch.ts")).toBe(true);
    expect(await eslint.isPathIgnored("packages/kernel/src/cli/main.ts")).toBe(false);
  });
});
