import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createReviewCommand } from "../../src/cli/commands/review.ts";
import { replayInCopies, type ReplayAsked } from "./review-replay-port.ts";

/**
 * REQ-070/S-2: `fx review` with a box that is a folder of this machine. Run as `node review-run-cli.ts <config> <arguments>`.
 * The scripts are the real ones; only the way to the box is not.
 */

/**
 * What goes wrong around the session:
 * - `moved`: `main` of the remote goes to `LATER_MAIN` at the first call of the box;
 * - `dropped`: the connection of the session fails while the description is on its way, which takes three seconds more;
 * - `lost`: the box answers no call after the one of the session;
 * - `busy`: another command holds the lock of the journal for two seconds from the end of the session;
 * - `kept once`, `kept`: the first call that removes the folder of the review fails, or each one;
 * - `no proofs`: the box rejects each call that runs proofs, and no other;
 * - `one session`: the box rejects each call that starts a session after the first one of this command;
 * - `stopped proofs`: a signal stops this command while the box runs its proofs, which end all the same.
 */
export type Fault = "moved" | "dropped" | "lost" | "busy" | "kept once" | "kept" | "no proofs" | "one session" | "stopped proofs";

/** The line of the script that removes the whole folder of the review. */
const REMOVES = 'rm -rf -- "$1"\n';

/** The ref of the remote that holds the next commit of `main`. */
export const LATER_MAIN = "refs/later/main";

export interface RunnerConfig {
  readonly claude: string;
  /** What the commands of the box have in their environment. */
  readonly env: Readonly<Record<string, string>>;
  /** Every call that the box gets, one JSON object a line. */
  readonly calls: string;
  /** Where this process writes its ID. */
  readonly runner: string;
  /** The box rejects each call. */
  readonly closed: boolean;
  readonly fault: Fault | null;
  /** The remote, and the folder that is kept for the pull request. */
  readonly remote: string;
  readonly kept: string;
}

/** One call of `run` (its script and arguments), `put` (its folder and the text of its files) or `replay` (its folder and its runs, without a file). */
export type BoxCall =
  | { readonly script: string; readonly args: readonly string[] }
  | { readonly folder: string; readonly files: Readonly<Record<string, string>>; readonly replays?: readonly ReplayAsked[] };

interface Ran {
  readonly exit: number | null;
  readonly stdout: string;
  readonly timed_out: boolean;
}

function runScript(env: NodeJS.ProcessEnv, script: string, args: readonly string[], seconds: number): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", ["-s", "--", ...args], { env, stdio: ["pipe", "pipe", "inherit"], detached: true });
    let [stdout, late] = ["", false];
    child.stdout.setEncoding("utf8").on("data", (text: string) => (stdout += text));
    // A script that ends before it read its whole input.
    child.stdin.on("error", () => undefined);
    child.stdin.end(script);
    const timer = setTimeout(() => {
      late = true;
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      child.stdout.destroy();
    }, seconds * 1000);
    child.on("error", reject);
    child.on("close", (exit) => {
      clearTimeout(timer);
      resolve({ exit: late ? null : exit, stdout, timed_out: late });
    });
  });
}

/** Writes each file at once, also in a folder that is read only for the session. */
async function putFiles(folder: string, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
  if (!isAbsolute(folder)) throw new Error(`not an absolute path: ${folder}`);
  for (const [name, bytes] of files) {
    const path = join(folder, name);
    await mkdir(dirname(path), { recursive: true });
    const { mode } = await stat(dirname(path));
    await chmod(dirname(path), mode | 0o700);
    await writeFile(`${path}.part`, bytes);
    await rename(`${path}.part`, path);
    await chmod(dirname(path), mode);
  }
}

async function getFile(path: string): Promise<Uint8Array | undefined> {
  const info = await lstat(path).catch(() => undefined);
  return info?.isFile() === true ? new Uint8Array(await readFile(path)) : undefined;
}

/** Ends when another process holds the lock of `kept`; it goes on without this one. */
function holdLock(kept: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("lock-holder.ts", import.meta.url)), kept], { stdio: ["ignore", "pipe", "inherit"] });
    child.stdout.once("data", () => {
      resolve();
    });
    child.once("close", () => {
      reject(new Error("no other command could hold the lock"));
    });
  });
}

export function localPorts({ claude, env, calls, closed, fault, remote, kept }: RunnerConfig): object {
  let [first, lost, stays] = [true, false, fault === "kept" || fault === "kept once"];
  let started = 0;
  const drop = new AbortController();
  const called = (call: BoxCall): void => {
    appendFileSync(calls, `${JSON.stringify(call)}\n`);
  };
  const reach = async <T>(work: () => Promise<T>): Promise<T> => {
    if (closed || lost) throw new Error("the box does not answer");
    return work();
  };
  /** The call that runs the session is the one that names the program. */
  const session = async (work: () => Promise<Ran>): Promise<Ran> => {
    started += 1;
    if (fault === "one session" && started > 1) throw new Error("the box does not answer");
    if (fault === "dropped") {
      void work().catch(() => undefined);
      await new Promise<void>((resolve) => {
        if (drop.signal.aborted) resolve();
        else drop.signal.addEventListener("abort", () => { resolve(); });
      });
      throw new Error("the box does not answer");
    }
    const result = await work();
    lost = fault === "lost";
    if (fault === "busy") await holdLock(kept);
    return result;
  };
  return {
    claude,
    now: () => new Date(),
    run: (script: string, args: readonly string[], seconds: number) => {
      called({ script, args });
      if (first && fault === "moved") execFileSync("git", ["-C", remote, "update-ref", "refs/heads/main", LATER_MAIN]);
      first = false;
      if (stays && script.endsWith(REMOVES)) {
        stays = fault === "kept";
        return Promise.reject(new Error("the box does not answer"));
      }
      const work = (): Promise<Ran> => runScript(env, script, args, seconds);
      return reach(() => (args.includes(claude) ? session(work) : work()));
    },
    put: (folder: string, files: ReadonlyMap<string, Uint8Array>) => {
      called({ folder, files: Object.fromEntries([...files].map(([name, bytes]) => [name, Buffer.from(bytes).toString("utf8")])) });
      return reach(async () => {
        if (fault === "dropped" && files.has("description.md")) {
          drop.abort();
          await wait(3000);
        }
        await putFiles(folder, files);
      });
    },
    get: (path: string) => reach(() => getFile(path)),
    replay: (folder: string, runs: readonly ReplayAsked[]) => {
      called({ folder, files: {}, replays: runs });
      return reach(async () => {
        if (fault === "no proofs") throw new Error("the box does not answer");
        if (fault === "stopped proofs") {
          const arrived = new Promise((resolve) => process.once("SIGTERM", resolve));
          process.kill(process.pid, "SIGTERM");
          // A listener of a signal does not keep the process alive; the timer does.
          await Promise.all([arrived, wait(200)]);
        }
        return replayInCopies(env, folder, runs);
      });
    },
  };
}

if (import.meta.main) {
  const [file = "", ...args] = process.argv.slice(2);
  const config = JSON.parse(await readFile(file, "utf8")) as RunnerConfig;
  writeFileSync(config.runner, String(process.pid));
  const ports = localPorts(config);
  process.exitCode = await createReviewCommand(ports as Parameters<typeof createReviewCommand>[0]).run({
    args,
    json: true,
    stdout: (text: string) => process.stdout.write(text),
    stderr: (text: string) => process.stderr.write(text),
  });
}
