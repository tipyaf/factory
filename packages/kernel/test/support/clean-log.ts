import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** REQ-080/S-4: a log with a header, two entries of 10 days ago and one of today. */

export interface LogText {
  readonly header: string;
  readonly old: string;
  readonly today: string;
  /** The three parts joined: the content of the file. */
  readonly all: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The time `days` days before `now`, to the minute. */
export function minuteOf(now: Date, days: number): string {
  return `${new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 16)}Z`;
}

/** The time `days` days before `now`, to the second. */
export function secondOf(now: Date, days: number): string {
  return `${new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 19)}Z`;
}

export function logText(now: Date): LogText {
  const header = "# Coordination log\n\nOne entry per event.\n";
  const old = `${minuteOf(now, 10)} [ada] started é\n  a detail of the start\n${secondOf(now, 10)} [ben] took the lock\n`;
  const today = `${minuteOf(now, 0)} [ada] still at work ü\n\n  a detail of today\n`;
  return { header, old, today, all: header + old + today };
}

/** The line that names the archive, with a time in one of the two forms that start an entry. */
export const ARCHIVE_LINE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z \[fx\] older entries are in (\S+)$/;

/** Splits the new content of a log at the line that names the archive; null when no line does. */
export function aroundArchiveLine(content: string): { readonly before: string; readonly archive: string; readonly after: string } | null {
  const all = content.split("\n");
  const at = all.findIndex((line) => ARCHIVE_LINE.test(line));
  const archive = ARCHIVE_LINE.exec(all[at] ?? "")?.[1];
  if (archive === undefined) return null;
  return { before: all.slice(0, at).map((line) => `${line}\n`).join(""), archive, after: all.slice(at + 1).join("\n") };
}

/** Runs `fn` on a fresh folder that holds `log.md` with the content, and removes the folder afterwards. */
export async function withLog(content: string | Buffer, fn: (log: { readonly folder: string; readonly file: string }) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-clean-log-")));
  try {
    const folder = join(parent, "logs");
    await mkdir(folder);
    const file = join(folder, "log.md");
    await writeFile(file, content);
    await fn({ folder, file });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}
