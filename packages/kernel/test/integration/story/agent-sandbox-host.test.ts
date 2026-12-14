import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

interface Settings {
  readonly sandbox?: { readonly filesystem?: { readonly denyWrite?: readonly string[] } };
  readonly permissions?: { readonly deny?: readonly string[] };
}

function settingsOf(args: readonly string[]): Settings {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as Settings;
}

describe("REQ-026/S-7 every agent run of the loop protects the host folders", () => {
  it("REQ-026/S-7/AC-4 every agent call denies writing the component's host folder, through Bash and through Edit and Write", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(dirname(repo.root), "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root, fake.env);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const host = join(await realpath(join(repo.worktrees, "REQ-010-S-1")), "packages", "kernel", "test", "integration", "host");
      const calls = (await fake.calls()).filter((call) => "prompt" in call);
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        const settings = settingsOf(call["args"] as string[]);
        expect(settings.sandbox?.filesystem?.denyWrite).toContain(host);
        expect(settings.permissions?.deny).toContain(`Edit(/${host}/**)`);
        expect(settings.permissions?.deny).toContain(`Write(/${host}/**)`);
      }
    });
  });
});
