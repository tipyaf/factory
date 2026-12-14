import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXTRA_SESSIONS_VARIABLE, sessionRoots } from "../../../src/engine/sandbox-paths.ts";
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
    // FIX-88: the green check runs this test in the agent sandbox, which denies /private/tmp/claude-<uid>, so the
    // other session's folder is made under an extra session folder; the default one stays hidden next to it.
    const defaultRoot = `/private/tmp/claude-${String(process.getuid?.() ?? 0)}`;
    const sessions = await mkdtemp(join(tmpdir(), "fx-sessions-"));
    expect(sessionRoots({ [EXTRA_SESSIONS_VARIABLE]: sessions })).toEqual([defaultRoot, sessions]);
    expect(sessionRoots({ [EXTRA_SESSIONS_VARIABLE]: "relative/sessions" })).toEqual([defaultRoot]);
    const other = await mkdtemp(join(sessions, "fx-other-session-"));
    try {
      await withStoryRepo(async (repo) => {
        const fake = await fakeClaude(join(dirname(repo.root), "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
        const env = { ...fake.env, [EXTRA_SESSIONS_VARIABLE]: sessions };
        const start = await fx(["story", "start", TARGET], repo.root, env);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        const result = await fx(["story", "red", TARGET], repo.root, env);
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
      await rm(sessions, { recursive: true, force: true });
    }
  });
});
