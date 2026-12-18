import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const SCRIPT = join(repoRoot, "scripts", "context-guard.mjs");
const GUARD_CONFIG = join(repoRoot, ".claude", "context-guard.json");
const STOP_REASON = "[context-guard] Context at 62 % (stop 60 %): new work is refused";
const dirs: string[] = [];

function workspace(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "context-guard-stop-")));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface HookOptions {
  readonly state: string;
  readonly handoff: string;
  readonly project?: string;
  readonly local?: string;
  readonly home?: string;
  readonly cwd?: string;
  /** The FACTORY_CONTEXT_WINDOW value; `null` leaves it unset. */
  readonly window?: string | null;
}

interface HookResult {
  readonly status: number | null;
  readonly stdout: string;
}

function hook(stdin: string, options: HookOptions): HookResult {
  const result = spawnSync(process.execPath, [SCRIPT], {
    input: stdin,
    encoding: "utf8",
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: options.project ?? repoRoot,
      FACTORY_CONTEXT_GUARD_DIR: options.state,
      FACTORY_CONTEXT_GUARD_CONFIG: options.local ?? join(options.state, "none.json"),
      FACTORY_HANDOFF_DIR: options.handoff,
      FACTORY_CONTEXT_WINDOW: options.window === null ? undefined : (options.window ?? "400000"),
      ...(options.home === undefined ? {} : { HOME: options.home }),
    },
  });
  return { status: result.status, stdout: result.stdout };
}

function transcript(dir: string, tokens: number): string {
  const path = join(dir, `t-${String(tokens)}.jsonl`);
  const line = { type: "assistant", isSidechain: false, message: { model: "m", usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: tokens } } };
  writeFileSync(path, JSON.stringify(line) + "\n");
  return path;
}

function preToolUse(transcriptPath: string, toolName: unknown, toolInput: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ session_id: "s-1", hook_event_name: "PreToolUse", transcript_path: transcriptPath, cwd: repoRoot, tool_name: toolName, tool_input: toolInput, ...extra });
}

interface Decision {
  readonly hookEventName: string;
  readonly permissionDecision: string;
  readonly permissionDecisionReason: string;
}

function decisionOf(out: HookResult): Decision {
  expect(out.status).toBe(0);
  expect(out.stdout).not.toBe("");
  return (JSON.parse(out.stdout) as { hookSpecificOutput: Decision }).hookSpecificOutput;
}

function expectDeny(out: HookResult): Decision {
  const decision = decisionOf(out);
  expect(decision.hookEventName).toBe("PreToolUse");
  expect(decision.permissionDecision).toBe("deny");
  return decision;
}

function expectSilent(out: HookResult): void {
  expect(out).toEqual({ status: 0, stdout: "" });
}

/** A temp project folder holding a copy of the repository's guard configuration, optionally changed. */
function project(dir: string, name: string, change?: (config: { config: Record<string, unknown>; bounds: Record<string, unknown> }) => void): string {
  const root = join(dir, name);
  mkdirSync(join(root, ".claude"), { recursive: true });
  if (change === undefined) {
    copyFileSync(GUARD_CONFIG, join(root, ".claude", "context-guard.json"));
  } else {
    const config = JSON.parse(readFileSync(GUARD_CONFIG, "utf8")) as { config: Record<string, unknown>; bounds: Record<string, unknown> };
    change(config);
    writeFileSync(join(root, ".claude", "context-guard.json"), JSON.stringify(config));
  }
  return root;
}

describe("REQ-043/S-4 the context guard refuses new tool calls at the stop", () => {
  it("REQ-043/S-4/AC-1 denies Bash, Agent, NotebookEdit, an MCP tool, an unknown tool and a Write outside the handoff, writing no state", () => {
    const dir = workspace();
    const state = join(dir, "state");
    mkdirSync(state);
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const at62 = transcript(dir, 248_000);
    const calls: readonly (readonly [string, Record<string, unknown>])[] = [
      ["Bash", { command: "ls" }],
      ["Agent", { description: "d", prompt: "p" }],
      ["NotebookEdit", { notebook_path: join(dir, "n.ipynb"), new_source: "x" }],
      ["mcp__x__y", {}],
      ["Unknown", {}],
      ["Write", { file_path: join(repoRoot, "README.md"), content: "x" }],
    ];
    for (const [tool, input] of calls) {
      const decision = expectDeny(hook(preToolUse(at62, tool, input), { state, handoff: handoffs }));
      expect(decision.permissionDecisionReason.startsWith(STOP_REASON)).toBe(true);
      expect(decision.permissionDecisionReason).toContain(handoffs);
    }
    expect(readdirSync(state)).toEqual([]);
  });

  it("REQ-043/S-4/AC-1 lets TaskStop and KillShell through at the stop, and Bash below it", () => {
    const dir = workspace();
    const state = join(dir, "state");
    mkdirSync(state);
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const at62 = transcript(dir, 248_000);
    expectSilent(hook(preToolUse(at62, "TaskStop", { task_id: "t1" }), { state, handoff: handoffs }));
    expectSilent(hook(preToolUse(at62, "KillShell", { shell_id: "b1" }), { state, handoff: handoffs }));
    expectSilent(hook(preToolUse(transcript(dir, 236_000), "Bash", { command: "ls" }), { state, handoff: handoffs }));
    expectDeny(hook(preToolUse(at62, "Bash", { command: "ls" }), { state, handoff: handoffs }));
    expect(readdirSync(state)).toEqual([]);
  });

  describe("AC-2 handoff confinement", () => {
    function setup() {
      const dir = workspace();
      const handoffs = join(dir, "handoffs");
      mkdirSync(handoffs);
      writeFileSync(join(dir, "outside.md"), "outside\n");
      writeFileSync(join(dir, "factory-coord.md"), "");
      const proj = project(dir, "proj");
      const options: HookOptions = { state: join(dir, "state"), handoff: handoffs, project: proj };
      return { dir, handoffs, options, at62: transcript(dir, 248_000) };
    }

    it("REQ-043/S-4/AC-2 lets Read, a Write of a handoff file and an Edit of the coordination log through at the stop", () => {
      const { dir, handoffs, options, at62 } = setup();
      expectSilent(hook(preToolUse(at62, "Read", { file_path: join(dir, "outside.md") }), options));
      expectSilent(hook(preToolUse(at62, "Write", { file_path: join(handoffs, "task.md"), content: "x" }), options));
      expectSilent(hook(preToolUse(at62, "Edit", { file_path: join(dir, "factory-coord.md"), old_string: "", new_string: "x" }), options));
      expectDeny(hook(preToolUse(at62, "Bash", { command: "ls" }), options));
    });

    it("REQ-043/S-4/AC-2 denies a Write that leaves the handoff by '..', a relative path or a folder that does not exist", () => {
      const { dir, handoffs, options, at62 } = setup();
      const targets = [`${handoffs}/../outside.md`, "task.md", join(dir, "nodir", "x.md"), join(handoffs, "newsub", "x.md")];
      for (const target of targets) expectDeny(hook(preToolUse(at62, "Write", { file_path: target, content: "x" }), options));
    });

    it("REQ-043/S-4/AC-2 denies a Write through a linked file or a linked folder in the handoff", () => {
      const { dir, handoffs, options, at62 } = setup();
      symlinkSync(join(dir, "outside.md"), join(handoffs, "link.md"));
      symlinkSync(dir, join(handoffs, "sub"));
      expectDeny(hook(preToolUse(at62, "Write", { file_path: join(handoffs, "link.md"), content: "x" }), options));
      expectDeny(hook(preToolUse(at62, "Write", { file_path: join(handoffs, "sub", "outside.md"), content: "x" }), options));
      expectDeny(hook(preToolUse(at62, "Write", { file_path: `${join(handoffs, "link.md")}/`, content: "x" }), options));
    });
  });

  it("REQ-043/S-4/AC-3 keeps the stop at 60 % against a local tuning file and a project configuration that set 90", () => {
    const dir = workspace();
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const at62 = transcript(dir, 248_000);
    const bash = preToolUse(at62, "Bash", { command: "ls" });
    const local = join(dir, "local.json");
    writeFileSync(local, JSON.stringify({ stop: 90 }));
    const tuned = expectDeny(hook(bash, { state: join(dir, "state-a"), handoff: handoffs, local }));
    expect(tuned.permissionDecisionReason).toContain("stop 60 %");
    const widened = project(dir, "proj", (config) => {
      config.config["stop"] = 90;
      config.bounds["stopMax"] = 90;
    });
    const fromProject = expectDeny(hook(bash, { state: join(dir, "state-b"), handoff: handoffs, project: widened }));
    expect(fromProject.permissionDecisionReason).toContain("stop 60 %");
  });

  it("REQ-043/S-4/AC-3 denies a Write when the handoff folder is the root, the project folder or a folder inside it", () => {
    const dir = workspace();
    const proj = project(dir, "proj");
    writeFileSync(join(proj, "README.md"), "readme\n");
    mkdirSync(join(proj, "packages"));
    writeFileSync(join(proj, "packages", "a.ts"), "export {};\n");
    const at62 = transcript(dir, 248_000);
    const state = join(dir, "state");
    const cases: readonly (readonly [string, string])[] = [
      ["/", join(proj, "README.md")],
      [proj, join(proj, "README.md")],
      [join(proj, "packages"), join(proj, "packages", "a.ts")],
    ];
    for (const [handoff, target] of cases) {
      expectDeny(hook(preToolUse(at62, "Write", { file_path: target, content: "x" }), { state, handoff, project: proj }));
    }
  });

  it("REQ-043/S-4/AC-3 denies an Edit of the coordination log when the handoff folder is the root", () => {
    const dir = workspace();
    const proj = project(dir, "proj");
    writeFileSync(join(dir, "factory-coord.md"), "");
    const at62 = transcript(dir, 248_000);
    const edit = preToolUse(at62, "Edit", { file_path: join(dir, "factory-coord.md"), old_string: "", new_string: "x" });
    expectDeny(hook(edit, { state: join(dir, "state"), handoff: "/", project: proj }));
  });

  it("REQ-043/S-4/AC-4 exits 0 silently on bad input, a missing transcript and a subagent, logging the error", () => {
    const dir = workspace();
    const state = join(dir, "state");
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const options: HookOptions = { state, handoff: handoffs };
    expectSilent(hook("not json", options));
    expect(readFileSync(join(state, "errors.log"), "utf8").trim().split("\n")).toHaveLength(1);
    expectSilent(hook(preToolUse(join(dir, "none.jsonl"), "Bash", { command: "ls" }), options));
    const at62 = transcript(dir, 248_000);
    expectSilent(hook(preToolUse(at62, "Bash", { command: "ls" }, { agent_id: "a1" }), options));
    expectDeny(hook(preToolUse(at62, "Bash", { command: "ls" }), options));
  });

  it("REQ-043/S-4/AC-4 registers the guard on PreToolUse with matcher * and the command of the three other events", () => {
    interface Entry {
      readonly matcher?: string;
      readonly hooks: readonly { readonly type: string; readonly command: string }[];
    }
    const settings = JSON.parse(readFileSync(join(repoRoot, ".claude", "settings.json"), "utf8")) as { hooks: Record<string, readonly Entry[] | undefined> };
    const commandOf = (event: string): string | undefined => settings.hooks[event]?.[0]?.hooks[0]?.command;
    const pre = settings.hooks["PreToolUse"];
    expect(pre).toHaveLength(1);
    expect(pre?.[0]?.matcher).toBe("*");
    expect(pre?.[0]?.hooks).toHaveLength(1);
    expect(pre?.[0]?.hooks[0]?.type).toBe("command");
    const command = commandOf("PreToolUse");
    expect(command).toBeDefined();
    for (const event of ["SessionStart", "UserPromptSubmit", "PostToolUse"]) expect(commandOf(event)).toBe(command);
  });

  it("REQ-043/S-4/AC-6 denies a Write when the handoff folder is the project or HOME in another letter case", (context) => {
    const dir = workspace();
    const proj = project(dir, "Proj");
    writeFileSync(join(proj, "README.md"), "readme\n");
    const home = join(dir, "Home");
    mkdirSync(home);
    writeFileSync(join(home, ".zshrc"), "\n");
    if (!existsSync(join(dir, "PROJ"))) {
      context.skip();
      return;
    }
    const at62 = transcript(dir, 248_000);
    const state = join(dir, "state");
    const write = (target: string) => preToolUse(at62, "Write", { file_path: target, content: "x" });
    expectDeny(hook(write(join(proj, "README.md")), { state, handoff: proj, project: proj, home }));
    expectDeny(hook(write(join(home, ".zshrc")), { state, handoff: home, project: proj, home }));
    expectDeny(hook(write(join(dir, "PROJ", "README.md")), { state, handoff: join(dir, "PROJ"), project: proj, home }));
    expectDeny(hook(write(join(dir, "HOME", ".zshrc")), { state, handoff: join(dir, "HOME"), project: proj, home }));
  });

  it("REQ-043/S-4/AC-7 stays silent on a PreToolUse input without a string tool name, and denies the same input with Bash", () => {
    const dir = workspace();
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const options: HookOptions = { state: join(dir, "state"), handoff: handoffs };
    const at62 = transcript(dir, 248_000);
    const bash = JSON.parse(preToolUse(at62, "Bash", { command: "ls" })) as Record<string, unknown>;
    const withoutName = { ...bash };
    delete withoutName["tool_name"];
    expectSilent(hook(JSON.stringify(withoutName), options));
    expectSilent(hook(JSON.stringify({ ...bash, tool_name: 42 }), options));
    expectDeny(hook(JSON.stringify(bash), options));
  });

  it("REQ-043/S-4/AC-8 denies a Write when the handoff folder is the project's parent or a folder of the main checkout, and a relative path", () => {
    const dir = workspace();
    const state = join(dir, "state");
    const at62 = transcript(dir, 248_000);
    const proj = project(dir, "proj");
    writeFileSync(join(dir, "above.md"), "x\n");
    expectDeny(hook(preToolUse(at62, "Write", { file_path: join(dir, "above.md"), content: "x" }), { state, handoff: dir, project: proj }));
    const worktree = project(dir, join("main", ".claude", "worktrees", "w"));
    mkdirSync(join(dir, "main", "packages"));
    writeFileSync(join(dir, "main", "packages", "a.ts"), "export {};\n");
    expectDeny(hook(preToolUse(at62, "Write", { file_path: join(dir, "main", "packages", "a.ts"), content: "x" }), { state, handoff: join(dir, "main", "packages"), project: worktree }));
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    expectDeny(hook(preToolUse(at62, "Write", { file_path: "task.md", content: "x" }), { state, handoff: handoffs, project: proj, cwd: handoffs }));
  });

  it("REQ-043/S-4/AC-9 keeps the stop above the window: no FACTORY_CONTEXT_WINDOW never lifts it at 300 000 or 450 000 tokens", () => {
    const dir = workspace();
    const state = join(dir, "state");
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const options = { state, handoff: handoffs, window: null };
    const bash = (tokens: number): string => preToolUse(transcript(dir, tokens), "Bash", { command: "ls" });
    const note = "(window 400 000 assumed; a session with a larger window sets FACTORY_CONTEXT_WINDOW at launch)";
    expectSilent(hook(bash(230_000), options));
    for (const tokens of [300_000, 450_000, 900_000]) expect(expectDeny(hook(bash(tokens), options)).permissionDecisionReason.endsWith(note), String(tokens)).toBe(true);
    expectSilent(hook(bash(300_000), { ...options, window: "1000000" }));
    expect(expectDeny(hook(bash(450_000), { ...options, window: "400000" })).permissionDecisionReason.endsWith("(window 400 000 from FACTORY_CONTEXT_WINDOW)")).toBe(true);
  });

  it("REQ-043/S-4/AC-12 measures every event against one window: 450 000 tokens read 112 % on PostToolUse, UserPromptSubmit and PreToolUse", () => {
    const dir = workspace();
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const at450 = transcript(dir, 450_000);
    const event = (name: string, session: string): string => JSON.stringify({ session_id: session, hook_event_name: name, transcript_path: at450, cwd: repoRoot });
    const messageOf = (out: HookResult): string => {
      expect(out.status).toBe(0);
      return (JSON.parse(out.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    };
    const unset = { handoff: handoffs, window: null };
    for (const name of ["PostToolUse", "UserPromptSubmit"]) {
      const message = messageOf(hook(event(name, `s-${name}`), { ...unset, state: join(dir, `state-${name}`) }));
      expect(message, name).toContain("112 %");
      expect(message, name).not.toContain("45 %");
    }
    expect(expectDeny(hook(preToolUse(at450, "Bash", { command: "ls" }), { ...unset, state: join(dir, "state-pre") })).permissionDecisionReason).toContain("Context at 112 %");
    const wide = { handoff: handoffs, window: "1000000" };
    expect(messageOf(hook(event("PostToolUse", "s-wide"), { ...wide, state: join(dir, "state-wide") }))).toContain("45 %");
    expectSilent(hook(preToolUse(at450, "Bash", { command: "ls" }), { ...wide, state: join(dir, "state-wide-pre") }));
  });

  it("REQ-043/S-4/AC-10 keeps the stop when the project's configuration file sets a window of 1 000 000", () => {
    const dir = workspace();
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    const widened = project(dir, "proj", (config) => {
      config.config["window"] = 1_000_000;
    });
    const out = hook(preToolUse(transcript(dir, 248_000), "Bash", { command: "ls" }), { state: join(dir, "state"), handoff: handoffs, project: widened, window: null });
    expect(expectDeny(out).permissionDecisionReason).toContain("stop 60 %");
  });

  it("REQ-043/S-4/AC-11 refuses the destination of a linked coordination log, and allows the log when the handoff folder does not exist", () => {
    const dir = workspace();
    const state = join(dir, "state");
    const proj = project(dir, "proj");
    const at62 = transcript(dir, 248_000);
    const handoffs = join(dir, "handoffs");
    mkdirSync(handoffs);
    mkdirSync(join(dir, "secret"));
    writeFileSync(join(dir, "secret", "key"), "k\n");
    symlinkSync(join(dir, "secret", "key"), join(dir, "factory-coord.md"));
    expectDeny(hook(preToolUse(at62, "Write", { file_path: join(dir, "secret", "key"), content: "x" }), { state, handoff: handoffs, project: proj }));
    expectDeny(hook(preToolUse(at62, "Write", { file_path: join(dir, "factory-coord.md"), content: "x" }), { state, handoff: handoffs, project: proj }));
    rmSync(join(dir, "factory-coord.md"));
    writeFileSync(join(dir, "factory-coord.md"), "");
    expectSilent(hook(preToolUse(at62, "Edit", { file_path: join(dir, "factory-coord.md"), old_string: "", new_string: "x" }), { state, handoff: join(dir, "missing"), project: proj }));
  });
});
