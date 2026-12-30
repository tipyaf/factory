import { spawn } from "node:child_process";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { childEnv } from "./temp-workspace.ts";

/** REQ-083/S-1: another process that holds a lock, for a test that waits for it or kills it. */

/** The programs that hold a lock. Each is named by a URL, the form that `pnpm unused` reads. */
export const HELD_LOCK_HOLDER = fileURLToPath(new URL("held-lock-holder.ts", import.meta.url));
export const QUESTIONS_HOLDER = fileURLToPath(new URL("questions-holder.ts", import.meta.url));

export interface Holder {
  /** Kills the process with `SIGKILL` and waits for its end. */
  kill(): Promise<void>;
  /** Resolves once the process ended. */
  readonly ended: Promise<void>;
}

/** Starts the program at `program` and waits for its first words; throws with its errors when it ends without a word. */
export async function startHolder(program: string, args: readonly string[]): Promise<Holder> {
  const child = spawn(process.execPath, [program, ...args], { env: childEnv(), stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => {
    errors += chunk.toString();
  });
  const ended = new Promise<void>((resolve) => {
    child.once("close", () => {
      resolve();
    });
  });
  const spoke = new Promise<boolean>((resolve) => {
    child.stdout.once("data", () => {
      resolve(true);
    });
  });
  if (!(await Promise.race([spoke, ended.then(() => false)]))) throw new Error(`${basename(program)} ended before it held the lock: ${errors}`);
  return {
    ended,
    kill: async () => {
      child.kill("SIGKILL");
      await ended;
    },
  };
}
