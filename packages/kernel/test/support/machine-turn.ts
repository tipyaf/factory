import { chmod, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { takeLockIn } from "../../src/state/held-lock.ts";
import { until, withProcesses, type Processes, type RunningFx } from "./signals.ts";

/** REQ-086/S-1: the turn of the machine in a home folder of the test, so that no test waits for a real check. */

const HOLDER = fileURLToPath(new URL("machine-turn-holder.ts", import.meta.url));

/** The command that the first holder gives. */
export const HOLDER_COMMAND = "fx request check REQ-010";

export interface TurnWorld {
  readonly home: string;
  /** A folder that stands for the checkout of the first holder. */
  readonly checkout: string;
  readonly processes: Processes;
}

/** Whether the real home folder cannot be listed, as inside the sandbox of a command of `fx`. */
export function realHomeHidden(): Promise<boolean> {
  return readdir(homedir()).then(() => false, () => true);
}

/**
 * Makes `home` as visible as the real home folder. Inside a sandbox, `fx` runs a command only when that sandbox hides the home
 * folder (REQ-026/S-3/AC-7): it then gives of this folder the answer that it would give of the real one.
 */
async function hideAsReal(home: string): Promise<void> {
  if (await realHomeHidden()) await chmod(home, 0o300);
}

/** Gives `fn` a home folder, and ends every process it started. */
export async function withTurnHome<T>(fn: (world: TurnWorld) => Promise<T>): Promise<T> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "fx-turn-home-")));
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "fx-turn-checkout-")));
  try {
    await hideAsReal(home);
    let result: { readonly value: T } | undefined;
    await withProcesses(async (processes) => {
      result = { value: await fn({ home, checkout, processes }) };
    });
    if (result === undefined) throw new Error("the test gave no result");
    return result.value;
  } finally {
    await chmod(home, 0o700);
    await rm(home, { recursive: true, force: true });
    await rm(checkout, { recursive: true, force: true });
  }
}

/** Starts a process that asks for the turn. `env` is added to an environment without a marker; `repeatMs` is the time between two lines of its wait. */
export function askTurn(world: TurnWorld, command: string, env: Readonly<Record<string, string>> = {}, repeatMs?: number): RunningFx {
  return world.processes.start([world.home, world.checkout, command, ...(repeatMs === undefined ? [] : [String(repeatMs)])], world.checkout, env, HOLDER);
}

/** Waits until the output of `running` has `text`; an error with the output when the process ends without it. */
export async function says(running: RunningFx, text: string): Promise<void> {
  let ended = false;
  void running.ended.then(() => {
    ended = true;
  });
  await until(`the output has: ${text}`, () => {
    if (running.output().includes(text)) return Promise.resolve(true);
    if (ended) throw new Error(`ended without "${text}": ${running.output()}`);
    return Promise.resolve(undefined);
  });
}

/** Starts a process that holds the turn. */
export async function holdTurn(world: TurnWorld): Promise<RunningFx> {
  const holder = askTurn(world, HOLDER_COMMAND);
  await says(holder, "held");
  return holder;
}

/** What a waiting command prints of the process `holder`, up to the time. */
export function waitingLine(world: TurnWorld, holder: RunningFx): string {
  return `waiting for the machine turn: ${HOLDER_COMMAND} of ${world.checkout}, pid ${String(holder.pid)}, since `;
}

/** Whether nobody holds the turn: the lock `machine-turn` of the `.fx` folder of the home folder. */
export async function turnIsFree(home: string): Promise<boolean> {
  const lock = await takeLockIn(join(home, ".fx"), "machine-turn", 0);
  lock?.release();
  return lock !== undefined;
}
