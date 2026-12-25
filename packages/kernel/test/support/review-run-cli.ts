import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { chmod, lstat, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { createReviewCommand } from "../../src/cli/commands/review.ts";

/**
 * REQ-070/S-2: `fx review` with a box that is a folder of this machine. Run as `node review-run-cli.ts <config> <arguments>`.
 * The scripts are the real ones; only the way to the box is not.
 */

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
}

/** One call of `run` (its script and arguments) or `put` (its folder and the text of its files). */
export type BoxCall = { readonly script: string; readonly args: readonly string[] } | { readonly folder: string; readonly files: Readonly<Record<string, string>> };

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

function localPorts({ claude, env, calls, closed }: RunnerConfig): object {
  const called = (call: BoxCall): void => {
    appendFileSync(calls, `${JSON.stringify(call)}\n`);
  };
  const reach = async <T>(work: () => Promise<T>): Promise<T> => {
    if (closed) throw new Error("the box does not answer");
    return work();
  };
  return {
    claude,
    now: () => new Date(),
    run: (script: string, args: readonly string[], seconds: number) => {
      called({ script, args });
      return reach(() => runScript(env, script, args, seconds));
    },
    put: (folder: string, files: ReadonlyMap<string, Uint8Array>) => {
      called({ folder, files: Object.fromEntries([...files].map(([name, bytes]) => [name, Buffer.from(bytes).toString("utf8")])) });
      return reach(() => putFiles(folder, files));
    },
    get: (path: string) => reach(() => getFile(path)),
    replay: () => Promise.reject(new Error("no proof is run again in this story")),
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
