import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "..", "..", "context-guard.mjs");
const dirs: string[] = [];

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "context-guard-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function hook(stdin: string, stateDir: string, localConfig = join(stateDir, "none.json")) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    input: stdin,
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: join(import.meta.dirname, "..", "..", ".."),
      FACTORY_CONTEXT_GUARD_DIR: stateDir,
      FACTORY_CONTEXT_GUARD_CONFIG: localConfig,
      FACTORY_HANDOFF_DIR: "/handoffs",
      FACTORY_CONTEXT_WINDOW: "400000",
    },
  });
  return { status: result.status, stdout: result.stdout };
}

function transcript(dir: string, tokens: number): string {
  const path = join(dir, "t.jsonl");
  const line = { type: "assistant", isSidechain: false, message: { model: "m", usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: tokens } } };
  writeFileSync(path, JSON.stringify(line) + "\n");
  return path;
}

describe("context-guard hook entry point (ADR-0069)", () => {
  it("injects additionalContext once when a band is entered, then stays silent", () => {
    const dir = workspace();
    const input = (event: string) =>
      JSON.stringify({ session_id: "s-1", hook_event_name: event, transcript_path: transcript(dir, 150_000), cwd: dir });
    const first = hook(input("UserPromptSubmit"), join(dir, "state"));
    expect(first.status).toBe(0);
    const parsed = JSON.parse(first.stdout) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(parsed.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
    expect(parsed.hookSpecificOutput.additionalContext).toContain("Context at 37 %");
    const second = hook(input("PostToolUse"), join(dir, "state"));
    expect(second).toEqual({ status: 0, stdout: "" });
  });

  it("counts a compact from SessionStart and keeps the state out of the repository", () => {
    const dir = workspace();
    const out = hook(JSON.stringify({ session_id: "s-2", hook_event_name: "SessionStart", source: "compact" }), join(dir, "state"));
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("Compact 1/3 recorded");
    expect(readdirSync(join(dir, "state"))).toEqual(["s-2.json"]);
  });

  it("reads the local tuning file: handoff-only mode asks for a handoff at the compact threshold", () => {
    const dir = workspace();
    const local = join(dir, "local.json");
    writeFileSync(local, JSON.stringify({ mode: "handoff-only" }));
    const input = JSON.stringify({ session_id: "s-3", hook_event_name: "UserPromptSubmit", transcript_path: transcript(dir, 150_000) });
    const out = hook(input, join(dir, "state"), local);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("handoff-only mode");
  });

  it("exits 0 silently on bad input, a missing transcript or a subagent", () => {
    const dir = workspace();
    const state = join(dir, "state");
    expect(hook("not json", state)).toEqual({ status: 0, stdout: "" });
    expect(hook(JSON.stringify({ session_id: "s", hook_event_name: "UserPromptSubmit", transcript_path: join(dir, "none") }), state)).toEqual({ status: 0, stdout: "" });
    const sub = JSON.stringify({ session_id: "s", agent_id: "a", hook_event_name: "PostToolUse", transcript_path: transcript(dir, 300_000) });
    expect(hook(sub, state)).toEqual({ status: 0, stdout: "" });
  });
});
