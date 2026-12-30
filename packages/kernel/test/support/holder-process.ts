import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { childEnv } from "./temp-workspace.ts";

/** REQ-083/S-1: another process that holds a lock, for a test that waits for it or kills it. */

export interface Holder {
  /** Kills the process with `SIGKILL` and waits for its end. */
  kill(): Promise<void>;
  /** Resolves once the process ended. */
  readonly ended: Promise<void>;
}

/** Starts the program `name` of this folder and waits for its first words; throws with its errors when it ends without a word. */
export async function startHolder(name: string, args: readonly string[]): Promise<Holder> {
  const child = spawn(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), ...args], { env: childEnv(), stdio: ["ignore", "pipe", "pipe"] });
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
  if (!(await Promise.race([spoke, ended.then(() => false)]))) throw new Error(`${name} ended before it held the lock: ${errors}`);
  return {
    ended,
    kill: async () => {
      child.kill("SIGKILL");
      await ended;
    },
  };
}
