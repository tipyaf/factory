import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, MATH_FILE, MATH_GOOD, PROJECT_FILES, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

function projectWith(agents: readonly string[]): Record<string, string> {
  return { ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}agents:\n${agents.join("\n")}\n` };
}

function runArgs(calls: readonly Record<string, unknown>[]): string[][] {
  return calls.filter((call) => "prompt" in call).map((call) => call["args"] as string[]);
}

function after(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

describe("REQ-006/S-3 fx story run with agent settings", () => {
  it("REQ-006/S-3/AC-4 each agent runs with its own model and effort", async () => {
    const files = projectWith([
      "  test-author:",
      "    model: claude-opus-5-5",
      "    effort: medium",
      "  developer:",
      "    model: claude-sonnet-5-5",
      "    effort: low",
    ]);
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const [red, green] = runArgs(await fake.calls());
      expect(red && [after(red, "--model"), after(red, "--effort")]).toEqual(["claude-opus-5-5", "medium"]);
      expect(green && [after(green, "--model"), after(green, "--effort")]).toEqual(["claude-sonnet-5-5", "low"]);
    }, files);
  });

  it("REQ-006/S-3/AC-5 an invalid effort stops the loop before any run", async () => {
    const files = projectWith(["  test-author:", "    model: claude-opus-5-5", "    effort: extreme"]);
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("AGENT_EFFORT_INVALID");
      expect(runArgs(await fake.calls())).toEqual([]);
    }, files);
  });
});
