import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  DARWIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectNothingCopied,
  expectPlatformRefusal,
  output,
  withPlannerRepo,
} from "../../support/planner-repo.ts";

const STRAY = "packages/kernel/src/x.ts";
const STRAY_TEXT = "export const x = 1;\n";

/** Stray writes the planner hides from `git status` in its own worktree. */
const HIDDEN: readonly { readonly name: string; readonly run: FakeRun }[] = [
  {
    name: "a self-ignoring .gitignore",
    run: { write: { ...AGENT_FILES, [STRAY]: STRAY_TEXT, "packages/kernel/src/.gitignore": "*\n" } },
  },
  { name: "a commit", run: { write: { [STRAY]: STRAY_TEXT }, commit: "stray", after: AGENT_FILES } },
];

describe("REQ-031/S-4 a stray write hidden from git status copies nothing", () => {
  it("REQ-031/S-4/AC-4 a stray write hidden in the shared .git/info/exclude is refused and the exclude file is restored", async () => {
    await withPlannerRepo(async (repo) => {
      const exclude = join(repo.root, ".git", "info", "exclude");
      const before = await readFile(exclude, "utf8").catch(() => null);
      const fake = await fakeClaude(join(repo.parent, "fake"), [
        { write: { ...AGENT_FILES, [STRAY]: STRAY_TEXT }, append: { [exclude]: `\n${STRAY}\n` } },
      ]);
      const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake, 1);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      expect(printed).toContain("BREAKDOWN_WRITE_SCOPE");
      expect(printed).toContain(STRAY);
      // The kernel's own lines stay (REQ-083/S-2); the file already had `node_modules`.
      expect(await readFile(exclude, "utf8").catch(() => null)).toBe(`${before ?? ""}.vitest\n.fx\n`);
      await expectNothingCopied(repo.root);
      expect(await exists(join(repo.root, STRAY))).toBe(false);
      expect(await expectFailRecord(repo.root, 1, printed)).toContain("BREAKDOWN_WRITE_SCOPE");
      await expectCleanedUp(repo);
    });
  }, 120_000);

  it("REQ-031/S-4/AC-4 a stray write hidden by a self-ignoring .gitignore or by a commit in the worktree is refused", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(
        join(repo.parent, "fake"),
        HIDDEN.map((hidden) => hidden.run),
      );
      for (const [index, hidden] of HIDDEN.entries()) {
        const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
        if (!DARWIN) {
          await expectPlatformRefusal(repo, result, fake, index + 1);
          continue;
        }
        const printed = output(result);
        expect(result.code, `${hidden.name}\n${printed}`).toBe(1);
        expect(printed, hidden.name).toContain("BREAKDOWN_WRITE_SCOPE");
        expect(printed, hidden.name).toContain(STRAY);
        await expectNothingCopied(repo.root);
        expect(await exists(join(repo.root, STRAY)), hidden.name).toBe(false);
        expect(await expectFailRecord(repo.root, index + 1, printed), hidden.name).toContain("BREAKDOWN_WRITE_SCOPE");
        await expectCleanedUp(repo);
      }
    });
  }, 240_000);
});
