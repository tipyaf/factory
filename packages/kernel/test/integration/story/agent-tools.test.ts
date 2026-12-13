import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

describe("REQ-023/S-2 every agent run gets the tool list", () => {
  it("REQ-023/S-2/AC-2 every agent call of fx story red has --tools=Bash,Read,Write,Edit", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const agentCalls = (await fake.calls()).filter((call) => "prompt" in call);
      expect(agentCalls.length).toBeGreaterThan(0);
      for (const call of agentCalls) expect(call["args"]).toContain("--tools=Bash,Read,Write,Edit");
      expect(String(agentCalls[0]?.["prompt"])).toContain(TARGET);
    });
  });
});
