import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, MATH_FILE, MATH_GOOD, PROJECT_FILES, redDone, TARGET, withStoryRepo } from "../../support/story-repo.ts";

function after(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

describe("REQ-007/S-2 green step with the playbook body", () => {
  it("REQ-007/S-2/AC-3 the engine gets the body and the header's default effort", async () => {
    const files = { ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}agents:\n  developer:\n    model: claude-sonnet-5-5\n` };
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const runs = (await fake.calls()).filter((call) => "prompt" in call).map((call) => call["args"] as string[]);
      expect(runs).toHaveLength(1);
      const args = runs[0] ?? [];
      expect(after(args, "--model")).toBe("claude-sonnet-5-5");
      expect(after(args, "--effort")).toBe("medium");
      const system = after(args, "--append-system-prompt") ?? "---";
      expect(system.startsWith("---")).toBe(false);
      expect(system).toContain("## Mission");
    }, files);
  });
});
