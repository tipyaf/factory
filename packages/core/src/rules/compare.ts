import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { PROJECT_ID, RECORD_KINDS, type RecordKind } from "./boundary.ts";
import type { CopyRecord } from "./copy.ts";
import type { EntryKind } from "./sources.ts";

/** The SHA-256 of the lines of each `<project>/<kind>`. */
export type LineSets = ReadonlyMap<string, ReadonlySet<string>>;

export function exportFile(project: string, kind: string): string {
  return `${project}/${kind}.jsonl`;
}

/** An export names its folders after the keys of the database, which must not lead out of it. */
export function exportNameProblems(lines: readonly { readonly project: string; readonly kind: string }[]): Problem[] {
  const known = (kind: string): boolean => RECORD_KINDS.some((name) => name === kind);
  const sound = lines.every(({ project, kind }) => PROJECT_ID.test(project) && known(kind));
  return sound ? [] : [problem("PROJECT_ID_INVALID", "the copy holds a project or a kind whose name cannot be a file name")];
}

/** The path of the entry itself: with a final `/` or `/.`, a symbolic link would be followed. */
export function entryPath(path: string): string {
  return path.replace(/(?<=.)(?:\/\.?)+$/, "");
}

export function lineSets(records: readonly Pick<CopyRecord, "project" | "kind" | "sha256">[]): LineSets {
  const sets = new Map<string, Set<string>>();
  for (const { project, kind, sha256 } of records) {
    const key = `${project}/${kind}`;
    sets.set(key, (sets.get(key) ?? new Set()).add(sha256));
  }
  return sets;
}

function problem(code: string, message: string): Problem {
  return { code, message, line: 1 };
}

function lacking(from: LineSets, into: LineSets, code: string, what: string): Problem[] {
  return [...from].flatMap(([key, hashes]) => {
    const [first, ...rest] = [...hashes].filter((hash) => into.get(key)?.has(hash) !== true).sort();
    if (first === undefined) return [];
    return [problem(code, `${key}: lines ${what}: ${String(rest.length + 1)}, the first has SHA-256 ${first}`)];
  });
}

function emptySide(side: LineSets, name: string): Problem[] {
  return [...side.values()].some((hashes) => hashes.size > 0) ? [] : [problem("EXPORT_EMPTY", `the ${name} has no line`)];
}

export function compareLines(exported: LineSets, sources: LineSets): Problem[] {
  return [
    ...emptySide(exported, "export"),
    ...emptySide(sources, "set of sources"),
    ...lacking(sources, exported, "EXPORT_LINE_MISSING", "of the sources that are not exported"),
    ...lacking(exported, sources, "EXPORT_LINE_EXTRA", "exported that are not in the sources"),
  ];
}

export function unknownEntry(path: string): Problem {
  return { code: "EXPORT_FILE_UNKNOWN", message: `${path} is not written by an export`, line: 1, path };
}

function linkEntry(path: string): Problem {
  return { code: "SOURCE_LINK", message: `${path} is a symbolic link`, line: 1, path };
}

/** An entry at the top of an export folder is a folder of one project that holds files. */
export function projectEntryProblems(path: string, name: string, kind: EntryKind, entries: number): Problem[] {
  if (kind === "link") return [linkEntry(path)];
  return kind === "folder" && PROJECT_ID.test(name) && entries > 0 ? [] : [unknownEntry(path)];
}

export type RecordEntry = { readonly kind: RecordKind } | { readonly problems: readonly Problem[] };

export function recordEntry(path: string, name: string, kind: EntryKind): RecordEntry {
  if (kind === "link") return { problems: [linkEntry(path)] };
  const found = RECORD_KINDS.find((known) => `${known}.jsonl` === name);
  return kind === "file" && found !== undefined ? { kind: found } : { problems: [unknownEntry(path)] };
}
