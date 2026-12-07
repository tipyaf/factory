import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

describe("REQ-014/S-4 the engine runs on the subscription login", () => {
  it("REQ-014/S-4/AC-2 the engine process never sees an API key", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, { ...fake.env, ANTHROPIC_API_KEY: "sk-ant-test" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const [red] = (await fake.calls()).filter((call) => "prompt" in call);
      expect(red).toMatchObject({ apiKeySet: false });
    });
  });
});
