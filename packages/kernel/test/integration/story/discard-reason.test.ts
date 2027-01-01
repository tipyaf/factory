import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, redDone, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const JUNK = "packages/kernel/src/junk.ts";
const STAGED = "docs/node_modules/own.txt";
const HIDDEN = "hidden.txt";
const STRAY = "packages/kernel/test/unit/stray.test.ts";
const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";
const GAP_TEST = ['import { expect, it } from "vitest";', 'import { double } from "../../src/math.ts";', 'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });', ""].join("\n");

async function discards(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["target"] === TARGET && record["step"] === "discard");
}

describe("REQ-025/S-3 every discard record has a reason", () => {
  it("REQ-025/S-3/AC-4 the leftovers of an interrupted run are discarded with their reason", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await mkdir(join(worktree, "packages/kernel/src"), { recursive: true });
      await writeFile(join(worktree, JUNK), 'export const junk: number = "x";\n');
      await writeFile(join(worktree, MATH_FILE), "export function double(\n");
      // Git deletes these two as well, and `git add -A` takes neither: one is staged against an ignore rule, a changed ignore file hides the other.
      await mkdir(join(worktree, "docs/node_modules"), { recursive: true });
      await writeFile(join(worktree, STAGED), "staged by hand\n");
      await git(["add", "-f", STAGED], worktree);
      await writeFile(join(worktree, ".gitignore"), `node_modules/\n${HIDDEN}\n`);
      await writeFile(join(worktree, HIDDEN), "hidden\n");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const records = await discards(repo.root);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ paths: [".gitignore", STAGED, HIDDEN, JUNK, MATH_FILE], reason: "leftovers of an interrupted run" });
      const kept = String(records[0]?.["kept"]);
      expect(result.stderr).toContain(`git show --stat ${kept}`);
      const texts: string[] = [];
      for (const path of [STAGED, HIDDEN, JUNK, MATH_FILE]) texts.push(await git(["show", `${kept}:${path}`], repo.root));
      expect(texts).toEqual(["staged by hand", "hidden", 'export const junk: number = "x";', "export function double("]);
    });
  });

  it("REQ-025/S-3/AC-5 a fix round's taken-back commit is discarded with its reason", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: `git cat-file -e HEAD:${GAP_TEST_FILE}`, output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await appendLine(worktree, STRAY, { stray: true });
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", `test(${TARGET}): review`], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const record = (await discards(repo.root)).find((discard) => JSON.stringify(discard["paths"]) === JSON.stringify([STRAY]));
      expect(record).toMatchObject({ paths: [STRAY], reason: "the review commit of a fix round taken back" });
    });
  });
});
