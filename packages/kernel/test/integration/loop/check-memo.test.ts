import { chmod, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { forgetCalls, hooks, PROFILE, profileWithRule } from "../../support/check-calls.ts";
import { checkIdentity } from "../../../src/loop/check-identity.ts";
import { keptChecks } from "../../../src/loop/check-memo.ts";
import { runChecks } from "../../../src/loop/green.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { differingPart } from "../../../src/story/check-identity.ts";
import type { CheckResult } from "../../../src/story/green.ts";
import { put } from "../../support/link-repo.ts";
import { fx, git, LOCK_RUNNER_FOLDER, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, TARGET, unlockRunnerFolder, withStoryRepo } from "../../support/story-repo.ts";

/** The rule that passes and changes nothing. */
const QUIET = "echo fx-noted-rule";
const WRITTEN = "written-by-a-rule.txt";

afterEach(forgetCalls);

interface Checked {
  readonly context: StoryContext;
  readonly worktree: string;
  /** Makes `check` the command of the profile's rule TST-999. */
  readonly setRule: (check: string) => Promise<void>;
  /** Runs the checks, which must all pass, and expects a kept result. */
  readonly pass: () => Promise<void>;
}

const failedNames = (checks: readonly CheckResult[]): string[] => checks.filter((check) => !check.ok).map((check) => check.name);

/** A started story with its test and its code in the worktree, both uncommitted. */
async function withCheckedStory(fn: (story: Checked) => Promise<void>): Promise<void> {
  await withStoryRepo(async ({ root }) => {
    const start = await fx(["story", "start", TARGET], root);
    expect(start.code, start.stdout + start.stderr).toBe(0);
    const context = await openStory(root, TARGET);
    if (!("names" in context)) throw new Error(`the story does not open: ${JSON.stringify(context)}`);
    const { worktree } = context.names;
    await put(worktree, RED_TEST_FILE, RED_TEST);
    await put(worktree, MATH_FILE, MATH_GOOD);
    const pass = async (): Promise<void> => {
      expect(failedNames(await runChecks(context))).toEqual([]);
      expect(keptChecks(worktree)).toBeDefined();
    };
    const setRule = async (check: string): Promise<void> => writeFile(join(root, PROFILE), await profileWithRule(check));
    await setRule(QUIET);
    await fn({ context, worktree, setRule, pass });
  });
}

describe("the kept result of the story checks", () => {
  it("REQ-081/S-2/AC-3 keeps a complete pass that changes nothing", async () => {
    await withCheckedStory(async ({ context, worktree }) => {
      expect(keptChecks(worktree)).toBeUndefined();
      const before = Date.now();
      const checks = await runChecks(context);
      const after = Date.now();
      expect(failedNames(checks)).toEqual([]);
      const kept = keptChecks(worktree);
      if (kept === undefined) throw new Error("nothing is kept");
      expect(kept.checks).toEqual(checks);
      const checkedAt = Date.parse(kept.checkedAt);
      expect(checkedAt).toBeGreaterThanOrEqual(before);
      expect(checkedAt).toBeLessThanOrEqual(after);
      const now = await checkIdentity(context);
      if (now === undefined) throw new Error("checkIdentity cannot tell");
      expect(differingPart(kept.identity, now)).toBeUndefined();
      expect(keptChecks(context.root)).toBeUndefined();
    });
  });

  it("REQ-081/S-2/AC-3 canary: a rule that fails, a command that the sandbox refuses and a call that throws each drop the pass before them", async () => {
    await withCheckedStory(async ({ context, worktree, setRule, pass }) => {
      await pass();
      await setRule("false");
      expect(failedNames(await runChecks(context))).toEqual(["rule TST-999"]);
      expect(keptChecks(worktree), "a failing rule").toBeUndefined();

      await setRule(QUIET);
      await pass();
      hooks.refused = QUIET;
      expect(failedNames(await runChecks(context))).toEqual(["rule TST-999"]);
      expect(keptChecks(worktree), "a refused command").toBeUndefined();

      hooks.refused = undefined;
      await pass();
      hooks.before = ({ line }) => {
        if (line.includes(QUIET)) throw new Error("the check was cut off");
      };
      await expect(runChecks(context)).rejects.toThrow("the check was cut off");
      expect(keptChecks(worktree), "a call that throws").toBeUndefined();
    });
  }, 300_000);

  it("REQ-081/S-2/AC-3 canary: a pass that writes a file, or leaves a tool cache that cannot be removed, is not kept", async () => {
    await withCheckedStory(async ({ context, worktree, setRule, pass }) => {
      await pass();
      await setRule(`echo new > ${WRITTEN}`);
      expect(failedNames(await runChecks(context))).toEqual([]);
      expect(keptChecks(worktree), "a rule that writes a file").toBeUndefined();

      await rm(join(worktree, WRITTEN));
      await git(["reset", "-q"], worktree);
      await setRule(QUIET);
      await pass();
      await chmod(join(worktree, RED_TEST_FILE), 0o644);
      await writeFile(join(worktree, RED_TEST_FILE), LOCK_RUNNER_FOLDER + RED_TEST);
      try {
        expect(failedNames(await runChecks(context))).toEqual([]);
        expect(keptChecks(worktree), "a tool cache that stays").toBeUndefined();
      } finally {
        // It fails when the story test locked no folder.
        await unlockRunnerFolder(worktree);
      }
    });
  }, 300_000);
});
