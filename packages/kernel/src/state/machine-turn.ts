/**
 * The turn of the machine (REQ-086/S-1): one lock for each user of the computer, shared by every checkout, so that wide
 * checks take turns. The reason of the limit: two full runs at once gained nothing and pushed tests over their time limit
 * (2026-12-30). It is looked at again when a measure shows that the machine carries two.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readHolder, skipsTurn, waitingMessage, type TurnHolder } from "../story/machine-turn.ts";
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
}

/** Waits for the turn as long as it takes, printing its holder at once and then every 5 minutes; undefined, at once, for a marked command. */
export async function takeMachineTurn(request: TurnRequest): Promise<MachineTurn | undefined> {
  if (skipsTurn(request.env)) return undefined;
  const folder = join(request.home, ".fx");
  const record = join(folder, `${NAME}.json`);
  let lock = await takeLockIn(folder, NAME, 0);
  while (lock === undefined) {
    request.print(waitingMessage(readHolder(await readFile(record, "utf8").catch(() => undefined))));
    lock = await takeLockIn(folder, NAME, REPEAT_MS);
  }
  const holder: TurnHolder = { pid: process.pid, command: request.command, checkout: request.checkout, time: new Date().toISOString() };
  await writeFile(record, `${JSON.stringify(holder)}\n`);
  let held = true;
  return {
    release: async () => {
      if (!held) return;
      held = false;
      // Removed while the lock is still held, so that it is never the record of the next holder.
      await rm(record, { force: true });
      lock.release();
    },
  };
}
