import { createHash } from "node:crypto";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { RunnerKind } from "./runner-settings.ts";
import { folderVerdict, type FolderEntry } from "./schedule-lease.ts";

export const MAX_LIVE_BYTES = 16 * 1024;
const OTHERS_WRITE = 0o002;

/** The file `.fx/live/<name>.json` of the main checkout: one run that is going on. */
export interface LiveRun {
  readonly format: 1;
  readonly name: string;
  readonly target: string;
  readonly step: string;
  readonly agent: string;
  readonly runner: RunnerKind;
  readonly started_at: string;
  readonly time_limit_ms: number;
  /** The `fx` process. */
  readonly pid: number;
  readonly process_start: string | null;
}

export type LiveState = "alive" | "dead" | "unknown";

/** What the process table says of a pid. */
export interface ProcessFact {
  readonly exists: boolean;
  readonly start: string | null;
}

/** The name of a run of `checkout` started at the ISO time `at`; `random` is 8 hex digits. Pure. */
export function runName(input: { readonly checkout: string; readonly at: string; readonly random: string }): string {
  const prefix = createHash("sha256").update(input.checkout).digest("hex").slice(0, 12);
  return `fx-${prefix}-${input.at.replace(/[-:.]/g, "").toLowerCase()}-${input.random}`;
}

const isText = (value: unknown): boolean => typeof value === "string";

const FIELDS: Readonly<Record<keyof LiveRun, (value: unknown) => boolean>> = {
  format: (value) => value === 1,
  name: isText,
  target: isText,
  step: isText,
  agent: isText,
  runner: (value) => value === "direct" || value === "container",
  started_at: isText,
  time_limit_ms: (value) => Number.isFinite(value),
  // signal 0 to a pid of 0 or less would ask about a process group
  pid: (value) => Number.isSafeInteger(value) && (value as number) > 0,
  process_start: (value) => value === null || isText(value),
};

export type ParsedLiveRun = { readonly ok: true; readonly run: LiveRun } | { readonly ok: false; readonly reason: string };

const refused = (reason: string): ParsedLiveRun => ({ ok: false, reason });

/** The text of the live file `<name>.json`; a reason never quotes the text. Pure. */
export function parseLiveRun(text: string, name: string): ParsedLiveRun {
  if (Buffer.byteLength(text) > MAX_LIVE_BYTES) return refused("it is too large");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return refused("it is not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refused("it is not an object");
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !Object.hasOwn(FIELDS, key))) return refused("it has an unknown key");
  for (const [key, valid] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(record, key)) return refused("a key is missing");
    if (!valid(record[key])) return refused("a value has the wrong type");
  }
  if (record["name"] !== name) return refused("it carries another name than its file");
  return { ok: true, run: record as unknown as LiveRun };
}

/** Dead or alive only when the facts prove it; the time of day is not read. Pure. */
export function liveState(run: Pick<LiveRun, "process_start">, fact: ProcessFact): LiveState {
  if (!fact.exists) return "dead";
  if (run.process_start === null || fact.start === null) return "unknown";
  return run.process_start === fact.start ? "alive" : "dead";
}

/** `LIVE_FOLDER_UNSAFE` unless `folder` is a folder of this user that others cannot write. Pure. */
export function liveFolderProblem(folder: ".fx" | ".fx/live", entry: FolderEntry, uid: number): Problem | null {
  const verdict = folderVerdict(entry, uid);
  // a umask of 002 leaves `.fx` group-writable
  if (verdict === "ok" || (folder === ".fx" && verdict === "writable" && (entry.mode & OTHERS_WRITE) === 0)) return null;
  return problem("LIVE_FOLDER_UNSAFE", `${folder} is not safe for the live files (${verdict})`, 1);
}
