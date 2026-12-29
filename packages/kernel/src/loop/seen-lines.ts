import { closeSync, openSync, renameSync, rmSync, writeSync, constants } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { GATES_FILE } from "../state/records.ts";
import { STEPS_FILE } from "../state/steps.ts";
import { AMENDMENTS_FILE } from "./amend.ts";
import { lineHashes, missingLines, parseSeen, seenText, tornLineNumber, type SeenLines } from "../story/record-lines.ts";
import type { ResultProblem } from "../story/schedule-stop.ts";
import { readSafe } from "./schedule-children.ts";
import { O_NOFOLLOW_ANY } from "./schedule-lock.ts";

const SEEN_FILE = ".fx/scheduler/seen.json";
const FILES = [GATES_FILE, STEPS_FILE, ".factory/state/questions.jsonl", AMENDMENTS_FILE];
const SHRUNK = "SCHEDULE_STATE_SHRUNK";
const TORN = "STATE_TORN_LINE";
const CREATE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_ANY;

export interface StateLook {
  /** One for each record file that lost lines, or for a memory that cannot be read. */
  readonly problems: readonly ResultProblem[];
  /** How many remembered lines are gone; `undefined` when the memory cannot be read. */
  readonly missing: number | undefined;
  /** One for each torn line, without its text. */
  readonly torn: readonly string[];
  /** Makes the state found the new base. */
  remember(): void;
}

/** The text of a record file, empty when absent; `undefined` when it cannot be read, which the tick reports. */
async function readRecordText(root: string, path: string): Promise<string | undefined> {
  try {
    return await readFile(join(root, path), "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "" : undefined;
  }
}

function write(root: string, text: string): void {
  const path = join(root, SEEN_FILE);
  const temporary = `${path}.${String(process.pid)}.tmp`;
  rmSync(temporary, { force: true });
  const fd = openSync(temporary, CREATE_FLAGS, 0o600);
  try {
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

/** Compares the record files with what the scheduler remembers of them (REQ-074/S-5). */
export async function lookAtState(root: string, uid: number): Promise<StateLook> {
  const read = readSafe(root, SEEN_FILE, uid);
  const text = read !== undefined && "text" in read ? read.text : undefined;
  const remembered: SeenLines | undefined = read === undefined ? {} : text === undefined ? undefined : parseSeen(text);
  const problems: ResultProblem[] = [];
  const torn: string[] = [];
  const current: Record<string, readonly string[]> = {};
  let missing = 0;
  if (remembered === undefined) {
    const message = `${SEEN_FILE} cannot be read; look at the record files, then run fx schedule run --accept-state`;
    problems.push({ code: SHRUNK, message, path: SEEN_FILE });
  }
  for (const path of FILES) {
    const found = await readRecordText(root, path);
    const known = remembered?.[path] ?? [];
    if (found === undefined) {
      current[path] = known;
      continue;
    }
    const line = tornLineNumber(found);
    if (line !== undefined) torn.push(`${TORN} ${path} line ${String(line)}: a cut write, left out`);
    const hashes = lineHashes(found);
    current[path] = hashes;
    const gone = missingLines(known, hashes);
    if (gone === 0) continue;
    missing += gone;
    const message = `${path} misses ${String(gone)} of the lines it had; restore it, or run fx schedule run --accept-state`;
    problems.push({ code: SHRUNK, message, path });
  }
  return {
    problems,
    missing: remembered === undefined ? undefined : missing,
    torn,
    remember() {
      const next = seenText(current);
      if (next !== text) write(root, next);
    },
  };
}
