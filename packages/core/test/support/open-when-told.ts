/**
 * A child process of the concurrency test: it says `ready`, waits for its order, opens the database at the time `at`,
 * and sends the problem codes and the journal mode it read.
 */
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openDatabase } from "../../src/db/database.ts";

export interface OpenOrder {
  readonly folder: string;
  readonly home: string;
  readonly at: number;
}

export interface OpenReport {
  readonly ok: boolean;
  readonly codes: readonly string[];
  readonly journalMode: unknown;
}

function open({ folder, home, at }: OpenOrder): OpenReport {
  // A busy wait: a timer would spread the starts over several milliseconds.
  while (Date.now() < at);
  const result = openDatabase({ folder, home, create: true });
  if (!result.ok) return { ok: false, codes: result.problems.map((problem: Problem) => problem.code), journalMode: null };
  const journalMode: unknown = result.database.settings().journal_mode;
  result.database.close();
  return { ok: true, codes: [], journalMode };
}

process.once("message", (order) => {
  process.send?.(open(order as OpenOrder), undefined, undefined, () => {
    process.disconnect?.();
  });
});
process.send?.("ready");
