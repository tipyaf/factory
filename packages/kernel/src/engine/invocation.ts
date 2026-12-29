import { posix } from "node:path";
import type { CacheTtl } from "../story/config.ts";
import { sandboxSettings } from "../story/sandbox.ts";
import { agentEnv, sandboxPath } from "./env.ts";

export interface InvocationInput {
  readonly bin: string;
  readonly playbook: string;
  readonly prompt: string;
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly readablePaths: readonly string[];
  readonly tempDir: string;
  readonly protectedPaths?: readonly string[] | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
  readonly cacheTtl?: CacheTtl | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** The command line of a Stop hook, built by the kernel with quoted absolute paths. */
  readonly stopHook?: string | undefined;
  /** Absent: today's (macOS) settings. */
  readonly platform?: string;
  readonly uid?: number;
}

export interface Invocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdin: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Seconds a Stop hook may run: a type check of a component on a fresh worktree takes tens of seconds. */
const STOP_HOOK_TIMEOUT = 300;

const CACHE_TTL_VARIABLES: Readonly<Record<CacheTtl, string>> = { "5m": "FORCE_PROMPT_CACHING_5M", "1h": "ENABLE_PROMPT_CACHING_1H" };

/**
 * Rules on paths under `workdir`, written as absolute paths (`//<workdir>/<path>`). Claude Code resolves a relative
 * rule against the session's current directory, which a `cd` in the agent's Bash moves: the agent would then lose
 * its writable paths and escape its read-only ones.
 */
function fileRules(workdir: string, paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const absolute = `/${posix.join(workdir, path)}`;
    return [`Edit(${absolute})`, `Write(${absolute})`];
  });
}

/**
 * The headless Claude Code call for one agent run. With the `dontAsk` mode, a tool call no rule
 * allows is refused, so edits are possible only on `writablePaths`, and never on `readOnlyPaths`, both relative to
 * `workdir`. Pure.
 */
export function buildInvocation(input: InvocationInput): Invocation {
  const hooks = input.stopHook === undefined ? {} : { hooks: { Stop: [{ hooks: [{ type: "command", command: input.stopHook, timeout: STOP_HOOK_TIMEOUT }] }] } };
  const settings = {
    sandbox: sandboxSettings({ workdir: input.workdir, root: input.root, hiddenPaths: input.hiddenPaths, readablePaths: input.readablePaths, protectedPaths: input.protectedPaths, platform: input.platform ?? "darwin", uid: input.uid }),
    permissions: {
      defaultMode: "dontAsk",
      allow: ["Bash", `Read(/${posix.join(input.workdir, "**")})`, ...fileRules(input.workdir, input.writablePaths)],
      deny: ["Bash(gh *)", "Bash(security *)", ...fileRules(input.workdir, input.readOnlyPaths)],
    },
    ...hooks,
  };
  const env = agentEnv(input.env);
  if (env["PATH"] !== undefined) env["PATH"] = sandboxPath(env["PATH"], env["HOME"], input.readablePaths);
  return {
    command: input.bin,
    args: [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--permission-mode",
      "dontAsk",
      "--settings",
      JSON.stringify(settings),
      "--append-system-prompt",
      input.playbook,
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--tools=Bash,Read,Write,Edit",
      ...(input.model === undefined ? [] : ["--model", input.model]),
      ...(input.effort === undefined ? [] : ["--effort", input.effort]),
    ],
    cwd: input.workdir,
    stdin: input.prompt,
    env: {
      ...env,
      FX_AGENT_RUN: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      XDG_CONFIG_HOME: input.tempDir,
      CLAUDE_CODE_TMPDIR: input.tempDir,
      ...(input.cacheTtl === undefined ? {} : { [CACHE_TTL_VARIABLES[input.cacheTtl]]: "1" }),
    },
  };
}

