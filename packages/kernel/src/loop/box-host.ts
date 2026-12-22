import { spawn } from "node:child_process";
import { lstat } from "node:fs/promises";
import { BOX_MARKER, boxMarkerValid, type MarkerFacts } from "../check/box-host.ts";

export interface BoxRunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface BoxRunOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly capture: boolean;
}

/** Runs a program without a shell; `capture: false` inherits the terminal; a program that cannot start gives code 127. */
export function boxHostRun(command: string, args: readonly string[], options: BoxRunOptions): Promise<BoxRunResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (result: BoxRunResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(command, [...args], {
      env: { ...options.env },
      cwd: options.cwd,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      done({ code: 127, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on("close", (code) => {
      done({ code: code ?? 1, stdout, stderr });
    });
  });
}

/** Whether this machine is a box: its marker is a root-owned regular file. Any error means false. */
export async function inBox(path: string = BOX_MARKER): Promise<boolean> {
  try {
    const stats = await lstat(path);
    const facts: MarkerFacts = { type: stats.isFile() ? "file" : stats.isSymbolicLink() ? "link" : stats.isDirectory() ? "dir" : "other", uid: stats.uid, mode: stats.mode };
    return boxMarkerValid(facts, process.platform);
  } catch {
    return false;
  }
}
