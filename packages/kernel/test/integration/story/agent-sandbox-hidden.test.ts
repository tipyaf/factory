import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

interface Filesystem {
  readonly denyRead?: readonly string[];
  readonly denyWrite?: readonly string[];
}

function filesystemOf(args: readonly string[]): Filesystem | undefined {
  return (JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as { sandbox?: { filesystem?: Filesystem } }).sandbox?.filesystem;
}

describe("REQ-026/S-5 every agent run of the loop hides the other sessions' folders", () => {
  it("REQ-026/S-5/AC-3 every agent call denies the folders under /tmp/claude-<uid> and moves the engine's temporary files", async () => {
    const sessions = `/private/tmp/claude-${String(process.getuid?.() ?? 0)}`;
    await mkdir(sessions, { recursive: true });
    const other = await mkdtemp(join(sessions, "fx-other-session-"));
    try {
      await withStoryRepo(async (repo) => {
        const fake = await fakeClaude(join(dirname(repo.root), "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
        const start = await fx(["story", "start", TARGET], repo.root, fake.env);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        const result = await fx(["story", "red", TARGET], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        const calls = (await fake.calls()).filter((call) => "prompt" in call);
        expect(calls.length).toBeGreaterThan(0);
        for (const call of calls) {
          const filesystem = filesystemOf(call["args"] as string[]);
          expect(filesystem?.denyRead).toContain(other);
          expect(filesystem?.denyWrite).toContain(other);
          expect(call["claudeCodeTmpdir"]).toBe(call["xdgConfigHome"]);
        }
      });
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});
