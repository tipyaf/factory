import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

interface Settings {
  readonly sandbox?: { readonly filesystem?: { readonly denyWrite?: readonly string[] } };
  readonly permissions?: { readonly deny?: readonly string[] };
}

function settingsOf(args: readonly string[]): Settings {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as Settings;
}

describe("REQ-026/S-8 every agent run of the loop protects .gitmodules and the hooks folder", () => {
  it("REQ-026/S-8/AC-7 every agent call denies writing .gitmodules and .githooks, through Bash and through Edit and Write", async () => {
    await withStoryRepo(async (repo) => {
      await git(["config", "core.hooksPath", ".githooks"], repo.root);
      const fake = await fakeClaude(join(dirname(repo.root), "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root, fake.env);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
      const gitmodules = join(worktree, ".gitmodules");
      const hooks = join(worktree, ".githooks");
      const calls = (await fake.calls()).filter((call) => "prompt" in call);
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        const settings = settingsOf(call["args"] as string[]);
        expect(settings.sandbox?.filesystem?.denyWrite).toContain(gitmodules);
        expect(settings.sandbox?.filesystem?.denyWrite).toContain(hooks);
        expect(settings.permissions?.deny).toContain(`Edit(/${gitmodules})`);
        expect(settings.permissions?.deny).toContain(`Write(/${gitmodules})`);
        expect(settings.permissions?.deny).toContain(`Edit(/${hooks}/**)`);
        expect(settings.permissions?.deny).toContain(`Write(/${hooks}/**)`);
      }
    });
  });
});
