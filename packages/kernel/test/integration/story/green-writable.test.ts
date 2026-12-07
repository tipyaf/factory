import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { storyNames } from "../../../src/story/workspace.ts";
import { fakeClaude, fx, git, MATH_FILE, MATH_GOOD, PROJECT_FILES, redDone, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const EXTRA = "packages/kernel/playbooks/extra.md";

/** S-1 predicting a playbook besides `math.ts`. */
const FILES = { [STORY]: (PROJECT_FILES[STORY] ?? "").replace(`  - ${MATH_FILE}`, `  - ${MATH_FILE}\n  - ${EXTRA}`) };

function allowed(args: readonly string[]): string[] {
  const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as { permissions?: { allow?: string[] } };
  return settings.permissions?.allow ?? [];
}

describe("REQ-006/S-5 green step with predicted files outside src", () => {
  it("REQ-006/S-5/AC-3 a predicted playbook is allowed to the developer and lands in the green commit", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD, [EXTRA]: "# Extra\n" } }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const runs = (await fake.calls()).filter((call) => "prompt" in call).map((call) => call["args"] as string[]);
      expect(runs).toHaveLength(1);
      // Absolute rules under the worktree; the temp root may be reached through a symlink (/var → /private/var).
      const worktree = basename(storyNames(TARGET, repo.root).worktree);
      const rules = allowed(runs[0] ?? []).filter((rule) => rule.startsWith("Write(//"));
      expect(rules.some((rule) => rule.endsWith(`/${worktree}/${EXTRA})`))).toBe(true);
      expect(rules.some((rule) => rule.endsWith(`/${worktree}/packages/kernel/src/**)`))).toBe(true);
      const files = (await git(["show", "--name-only", "--format=", "fx/REQ-010/S-1"], repo.root)).split("\n");
      expect(files).toContain(EXTRA);
      expect(files).toContain(MATH_FILE);
    }, FILES);
  });
});
