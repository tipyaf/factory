/** What `fx clean log` decides (REQ-080/S-4): the split of a log, what is refused, what is printed. Pure. */

import { parseTargetArgs } from "./clean.ts";

export const LOG_USAGE = "usage: fx clean log <file> [--keep-days <n>] [--apply]\n";

const DEFAULT_KEEP_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const ENTRY = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)Z/;

export interface LogArgs {
  readonly file: string;
  readonly keepDays: number;
  readonly apply: boolean;
}

/** The arguments after `log`; undefined on wrong usage. */
export function parseLogArgs(args: readonly string[]): LogArgs | undefined {
  const parsed = parseTargetArgs(args, "--keep-days");
  if (parsed === undefined) return undefined;
  const days = parsed.value ?? String(DEFAULT_KEEP_DAYS);
  if (!/^\d+$/.test(days) || Number(days) < 1) return undefined;
  return { file: parsed.target, keepDays: Number(days), apply: parsed.apply };
}

export interface LogSplit {
  readonly header: string;
  readonly old: string;
  readonly recent: string;
  readonly counts: { readonly old: number; readonly recent: number };
}

/** The header, then the entries older than the delay and the others, each in their order; null when there is no entry. */
export function splitLog(content: string, now: string, keepDays: number): LogSplit | null {
  const limit = Date.parse(now) - keepDays * DAY_MS;
  let header = "";
  const entries: { text: string; readonly old: boolean }[] = [];
  for (const line of content.split(/(?<=\n)/)) {
    const time = ENTRY.exec(line)?.[1];
    const last = entries.at(-1);
    if (time !== undefined) entries.push({ text: line, old: Date.parse(`${time}Z`) < limit });
    else if (last !== undefined) last.text += line;
    else header += line;
  }
  if (entries.length === 0) return null;
  const old = entries.filter((entry) => entry.old);
  const recent = entries.filter((entry) => !entry.old);
  const joined = (part: typeof entries): string => part.map((entry) => entry.text).join("");
  return { header, old: joined(old), recent: joined(recent), counts: { old: old.length, recent: recent.length } };
}

export interface LogTarget {
  readonly kind: "file" | "link" | "other" | "missing";
  /** The absolute path as given, and the one with every link followed. */
  readonly paths: readonly string[];
}

/** Why the path is not judged as a log; undefined when it is. */
export function targetRefusal({ kind, paths }: LogTarget): string | undefined {
  if (kind === "missing") return "there is no file at the path";
  if (kind === "link") return "the path is a link";
  if (kind === "other") return "the path is not a regular file";
  const state = paths.some((path) => path.split("/").some((part) => part.toLowerCase() === ".factory"));
  return state ? "the file is under a .factory folder" : undefined;
}

/** `<file>.<YYYYMMDDTHHMMSSZ>.archive`; `now` is an ISO time in UTC. */
export function archiveName(file: string, now: string): string {
  return `${file}.${now.slice(0, 19).replace(/[-:]/g, "")}Z.archive`;
}

/** What the new log gets: the header, the line that names the archive and the entries that stay. */
export function keptContent(archived: string, archive: string, now: string, keepDays: number): string {
  const split = splitLog(archived, now, keepDays);
  const line = `${now.slice(0, 19)}Z [fx] older entries are in ${archive}\n`;
  return `${split?.header ?? archived}${line}${split?.recent ?? ""}`;
}

export function listLine(counts: LogSplit["counts"]): string {
  const stay = counts.recent === 1 ? "1 entry stays" : `${String(counts.recent)} entries stay`;
  const move = counts.old === 1 ? "1 entry moves" : `${String(counts.old)} entries move`;
  return `${stay}, ${move}`;
}
