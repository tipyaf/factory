/**
 * The turn of the machine (REQ-086/S-1): one lock for each user of the computer, shared by every checkout, so that wide
 * checks take turns. The reason of the limit: two full runs at once gained nothing and pushed tests over their time limit
 * (2026-12-30). It is looked at again when a measure shows that the machine carries two.
 */
import { access, constants, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readHolder, skipsTurn, turnFailure, waitingMessage, type TurnHolder } from "../story/machine-turn.ts";
import { takeLockIn } from "./held-lock.ts";

const NAME = "machine-turn";
const REPEAT_MS = 5 * 60_000;

export interface MachineTurn {
  /** Frees the turn; a second call does nothing. */
  release(): Promise<void>;
}

export interface TurnRequest {
  /** The home folder of the user. */
  readonly home: string;
  readonly checkout: string;
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly print: (line: string) => void;
  /** The time between two lines of a wait; 5 minutes when absent. */
  readonly repeatMs?: number;
}

/** The turn cannot be taken: its folder, its lock or its record fails. A command stops then, as two wide checks at once would say nothing of each other. */
export class MachineTurnError extends Error {
  constructor(folder: string, cause: unknown) {
    super(turnFailure(folder, cause instanceof Error ? cause.message : String(cause)), { cause });
    this.name = "MachineTurnError";
  }
}

/**
 * Waits for the turn as long as it takes, printing its holder at once and then every 5 minutes; undefined, at once, for a
 * marked command. A `MachineTurnError` when the turn cannot be taken.
 */
export async function takeMachineTurn(request: TurnRequest): Promise<MachineTurn | undefined> {
  if (skipsTurn(request.env)) return undefined;
  const folder = join(request.home, ".fx");
  try {
    return await takeTurnIn(folder, request);
  } catch (error) {
    throw new MachineTurnError(folder, error);
  }
}

async function takeTurnIn(folder: string, request: TurnRequest): Promise<MachineTurn> {
  const record = join(folder, `${NAME}.json`);
  let lock = await takeLockIn(folder, NAME, 0);
  // SQLite opens a file that it cannot write for reading only, and then locks nothing: two commands would hold the turn.
  await access(join(folder, `${NAME}.sqlite`), constants.W_OK).catch((error: unknown) => {
    lock?.release();
    throw error;
  });
  while (lock === undefined) {
    request.print(waitingMessage(readHolder(await readFile(record, "utf8").catch(() => undefined))));
    lock = await takeLockIn(folder, NAME, request.repeatMs ?? REPEAT_MS);
  }
  const holder: TurnHolder = { pid: process.pid, command: request.command, checkout: request.checkout, time: new Date().toISOString() };
  try {
    await writeFile(record, `${JSON.stringify(holder)}\n`);
  } catch (error) {
    lock.release();
    throw error;
  }
  const taken = lock;
  let held = true;
  return {
    release: async () => {
      if (!held) return;
      held = false;
      // Removed while the lock is still held, so that it is never the record of the next holder. A record that cannot be removed keeps no turn.
      await rm(record, { force: true }).catch(() => undefined);
      taken.release();
    },
  };
}
