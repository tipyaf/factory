import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import type { Invocation } from "../../src/engine/claude-code.ts";
import { repoRoot, type RunResult } from "./temp-workspace.ts";

/** The pinned Claude Code (`FX_CLAUDE_BIN`, else `claude` on the `PATH`); throws when its version is not the pin. */
export function pinnedClaude(): string {
  const bin = process.env["FX_CLAUDE_BIN"] ?? "claude";
  const manifest = JSON.parse(readFileSync(join(repoRoot, "packages", "kernel", "package.json"), "utf8")) as { fx: { claudeCodeVersion: string } };
  const pin = manifest.fx.claudeCodeVersion;
  const version = execFileSync(bin, ["--version"], { encoding: "utf8" }).trim().split(" ")[0] ?? "";
  if (version !== pin) throw new Error(`these tests need Claude Code ${pin} (fx.claudeCodeVersion), "${bin} --version" gives ${version}`);
  return bin;
}

/** The absolute path of `name` on the test's `PATH`. */
export function onPath(name: string): string {
  for (const dir of (process.env["PATH"] ?? "").split(delimiter)) {
    if (isAbsolute(dir) && existsSync(join(dir, name))) return join(dir, name);
  }
  throw new Error(`${name} is not on the test's PATH`);
}

export interface EngineRun {
  readonly invocation: Invocation;
  /** The temporary home folder of the run. */
  readonly home: string;
  /** The fake model server's URL. */
  readonly baseUrl: string;
  /** Runs the engine through `sandbox-exec` with this profile. */
  readonly outerProfile?: string;
}

/**
 * Runs the exact `command`, `args`, `cwd` and `stdin` of an invocation, with its environment plus the fake model
 * server, a dummy API key, the temporary home folder and no nonessential traffic.
 */
export function runEngine(run: EngineRun): Promise<RunResult> {
  const { invocation } = run;
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(invocation.env)) if (value !== undefined) env[key] = value;
  Object.assign(env, { ANTHROPIC_BASE_URL: run.baseUrl, ANTHROPIC_API_KEY: "sk-ant-fake", HOME: run.home, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" });
  const [command, args] = run.outerProfile === undefined ? [invocation.command, invocation.args] : ["/usr/bin/sandbox-exec", ["-p", run.outerProfile, invocation.command, ...invocation.args]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: invocation.cwd, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.stdin.end(invocation.stdin);
  });
}

/** Quotes a string for `sh`. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}
