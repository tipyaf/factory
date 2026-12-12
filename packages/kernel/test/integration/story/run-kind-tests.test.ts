import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { storyNames } from "../../../src/story/workspace.ts";
import { fakeClaude, fx, git, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const PROJECT = ".factory/project.yaml";
const EQUIVALENT = ".factory/mutation/equivalent.yaml";
const EQUIVALENT_TEXT = "format: 1\nmutants: []\n";
const TEST_FILE = "packages/kernel/test/unit/math-owned.test.ts";
const PASSING_TEST = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

/** Review on, S-1 a test-only story predicting `equivalent.yaml`, and `math.ts` already built. */
const FILES = {
  [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n"),
  [STORY]: (PROJECT_FILES[STORY] ?? "")
    .replace("component: kernel\n", "component: kernel\nkind: tests\n")
    .replace(`  - ${MATH_FILE}`, `  - ${MATH_FILE}\n  - ${EQUIVALENT}`),
  [MATH_FILE]: MATH_GOOD,
};

function allowed(args: readonly string[]): string[] {
  const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as { permissions?: { allow?: string[] } };
  return settings.permissions?.allow ?? [];
}

describe("REQ-016/S-6 fx story run of a test-only story", () => {
  it("REQ-016/S-6/AC-4 runs from red to land with one agent run and no green commit", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [TEST_FILE]: PASSING_TEST, [EQUIVALENT]: EQUIVALENT_TEXT } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const runs = (await fake.calls()).filter((call) => "prompt" in call);
      expect(runs).toHaveLength(1);
      const prompt = String(runs[0]?.["prompt"]);
      expect(prompt).toMatch(/current code/i);
      expect(prompt).toMatch(/must pass/i);
      const worktree = basename(storyNames(TARGET, repo.root).worktree);
      const rules = allowed((runs[0]?.["args"] as string[] | undefined) ?? []).filter((rule) => rule.startsWith("Write(//"));
      expect(rules.some((rule) => rule.endsWith(`/${worktree}/${EQUIVALENT})`))).toBe(true);
      expect(rules.filter((rule) => rule.includes(MATH_FILE))).toEqual([]);

      expect(await git(["show", `${INTEGRATION}:${TEST_FILE}`], repo.root)).toBe(PASSING_TEST.trim());
      expect(await git(["show", `${INTEGRATION}:${EQUIVALENT}`], repo.root)).toBe(EQUIVALENT_TEXT.trim());
      const subjects = (await git(["log", "--format=%s", INTEGRATION], repo.root)).split("\n");
      expect(subjects).toContain(`test(${TARGET}): red`);
      expect(subjects).not.toContain(`feat(${TARGET}): green`);

      const checklist = parse(await readFile(join(repo.root, REQ, "checklists", "build-S-1.yaml"), "utf8")) as { items: { id: string; state: string }[] };
      expect(checklist.items.length).toBeGreaterThan(0);
      expect(checklist.items.filter((item) => item.state !== "covered")).toEqual([]);
    }, FILES);
  });
});
