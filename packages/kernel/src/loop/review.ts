import { spawn } from "node:child_process";
import type { Replay } from "../story/review.ts";

const REPLAY_TIMEOUT_MS = 120_000;

/** Runs a finding's proof command with `sh -c` from the worktree. */
export function replayProof(command: string, worktree: string): Promise<Replay> {
  return new Promise((resolve) => {
    let timedOut = false;
    const child = spawn("sh", ["-c", command], { cwd: worktree, stdio: "ignore" });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, REPLAY_TIMEOUT_MS);
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ exitCode: 127, timedOut: false });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, timedOut });
    });
  });
}
