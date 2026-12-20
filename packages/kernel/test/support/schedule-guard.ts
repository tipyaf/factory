import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { createRegistry, type Command, type CommandIo, type Registry } from "../../src/cli/registry.ts";
import { acquireLease } from "../../src/loop/schedule-lock.ts";
import { LEASE, leaseText, writeDated, type Lease } from "./schedule-lease.ts";
import type { RunResult } from "./temp-workspace.ts";

/** REQ-033/S-6: the leases, folders and outputs of the guard's tests. */

export const COMMANDS = ".fx/scheduler/commands";
export const TOKEN_ENV = "FACTORY_SCHEDULED_BY";

export function output(result: RunResult): string {
  return `${result.stdout}${result.stderr}`;
}

export function lines(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

/** The pid of a process that has ended. */
export function deadPid(): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-e", "0"]);
    child.on("error", reject);
    child.on("close", () => {
      if (child.pid === undefined) reject(new Error("no pid"));
      else resolve(child.pid);
    });
  });
}

/** Acquires a lease owned by the test process (macOS only). */
export async function liveLease(root: string): Promise<Lease> {
  const acquired = await acquireLease(root);
  if (!acquired.ok) throw new Error(`expected a lease, got ${JSON.stringify(acquired.problems)}`);
  return acquired.lease;
}

/** Writes `.fx/scheduler/lease.json` by hand for `pid` on this host, fresh, with `token`; the folders are made 0700 if missing. */
export async function leaseByHand(root: string, pid: number, token?: string): Promise<void> {
  await mkdir(join(root, ".fx/scheduler"), { recursive: true, mode: 0o700 });
  await writeDated(root, LEASE, leaseText({ pid, host: hostname(), ...(token === undefined ? {} : { token }) }), Date.now());
}

export interface Registered {
  readonly name: string;
  readonly mode: number;
  readonly entry: Record<string, unknown>;
}

/** The files of `.fx/scheduler/commands`, with their mode and parsed text; `undefined` when the folder does not exist. */
export async function registered(root: string): Promise<Registered[] | undefined> {
  const dir = join(root, COMMANDS);
  let names: string[];
  try {
    names = (await readdir(dir)).sort();
  } catch {
    return undefined;
  }
  const found: Registered[] = [];
  for (const name of names) {
    const path = join(dir, name);
    const mode = (await stat(path)).mode & 0o777;
    const entry = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    found.push({ name, mode, entry });
  }
  return found;
}

export interface CapturedIo extends CommandIo {
  readonly out: string[];
  readonly err: string[];
}

export function captureIo(): CapturedIo {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: (text) => out.push(text), stderr: (text) => err.push(text) };
}

export function registryOf(...commands: Command[]): Registry {
  const registry = createRegistry();
  for (const command of commands) registry.register(command);
  return registry;
}
