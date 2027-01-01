import { spawnSync } from "node:child_process";

export type GitArguments = readonly ["show-ref" | "rev-parse" | "ls-tree" | "cat-file", ...string[]];

const SETTINGS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.allow=never", "--no-replace-objects"];

export interface GitRun {
  /** Null when git did not run to its end. */
  readonly status: number | null;
  readonly stdout: Buffer;
}

export const GIT_TIMEOUT_MS = 30_000;

/** Runs a git command that reads the checkout; `input`, when given, goes to its standard input. */
export function readGit(checkout: string, args: GitArguments, timeoutMs = GIT_TIMEOUT_MS, input?: string): GitRun {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  // A checkout's own `protocol.<name>.allow` wins over `protocol.allow`: these two hold against it.
  const env = { ...own, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" };
  try {
    const run = spawnSync("git", [...SETTINGS, ...args], { cwd: checkout, env, maxBuffer: Infinity, timeout: timeoutMs, killSignal: "SIGKILL", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"] });
    return { status: run.status, stdout: run.stdout };
  } catch {
    // An argument that no process can take, such as a NUL character, throws.
    return { status: null, stdout: Buffer.alloc(0) };
  }
}

/** The rows of an `ls-tree -z` output: the words before the tab, and the path. */
export function treeRows(stdout: Buffer): { readonly words: readonly string[]; readonly path: string }[] {
  return stdout
    .toString()
    .split("\0")
    .filter((row) => row !== "")
    .map((row) => {
      const tab = row.indexOf("\t");
      return { words: row.slice(0, tab).split(/ +/), path: row.slice(tab + 1) };
    });
}
