import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, PROJECT_FILES, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

describe("REQ-021/S-3 a story run passes the agent's cache TTL", () => {
  it("REQ-021/S-3/AC-3 the test author gets FORCE_PROMPT_CACHING_5M", async () => {
    const files = { ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}agents:\n  test-author:\n    cache_ttl: 5m\n` };
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const [red] = (await fake.calls()).filter((call) => "prompt" in call);
      expect(red?.["envNames"]).toContain("FORCE_PROMPT_CACHING_5M");
    }, files);
  });
});
