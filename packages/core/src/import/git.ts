import { spawnSync } from "node:child_process";

export type GitArguments = readonly ["show-ref" | "rev-parse" | "ls-tree" | "cat-file", ...string[]];

const SETTINGS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "protocol.allow=never", "--no-replace-objects"];

/** The output of a git command that reads the checkout, or undefined when it fails. */
export function readGit(checkout: string, args: GitArguments): Buffer | undefined {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  // A checkout's own `protocol.<name>.allow` wins over `protocol.allow`: these two hold against it.
  const env = { ...own, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" };
  const run = spawnSync("git", [...SETTINGS, ...args], { cwd: checkout, env, maxBuffer: Infinity, stdio: ["ignore", "pipe", "ignore"] });
  return run.status === 0 ? run.stdout : undefined;
}
