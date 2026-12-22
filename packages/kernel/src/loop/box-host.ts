import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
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

/** The text of the reach file (latin1: one char per byte, so a write keeps every byte) read through one checked handle: a missing file is empty, a link or a non-regular file is refused. */
export async function readReachFile(file: string): Promise<{ readonly text: string } | { readonly unsafe: string }> {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return { text: "" };
    return { unsafe: `${file} cannot be opened as a regular file (a link?)` };
  }
  try {
    if (!(await handle.stat()).isFile()) return { unsafe: `${file} is not a regular file` };
    return { text: await handle.readFile("latin1") };
  } finally {
    await handle.close();
  }
}

/** Writes the reach file whole: the folder with mode 0700 when missing, a fresh file (mode 0600) in it, then `rename`. */
export async function writeReachFile(file: string, text: string): Promise<void> {
  const folder = dirname(file);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = join(folder, `.${basename(file)}.${String(process.pid)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(temporary, text, { flag: "wx", mode: 0o600, encoding: "latin1" });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
