import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

describe("REQ-015/S-6 agents receive an allowlisted environment", () => {
  it("REQ-015/S-6/AC-2 no token reaches the test author of the red step", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, { ...fake.env, GH_TOKEN: "ghp_fake" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const [red] = (await fake.calls()).filter((call) => "prompt" in call);
      const names = red?.["envNames"];
      expect(names).toContain("PATH");
      expect(names).toContain("HOME");
      expect(names).not.toContain("GH_TOKEN");
    });
  });
});
