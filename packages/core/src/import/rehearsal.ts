import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openCopy, type ExportedLine } from "../db/database.ts";
import { createPrivate, lstat, readDataPath } from "../db/data-folder.ts";
import { parseStateFile, type Outcome, type RecordKind, type RecordLine } from "../rules/boundary.ts";
import { compareLines, entryPath, exportFile, exportNameProblems, lineSets, projectEntryProblems, recordEntry, unknownEntry } from "../rules/compare.ts";
import { exportTargetProblems } from "../rules/data-path.ts";
import type { EntryKind } from "../rules/sources.ts";
import { readSources } from "./importer.ts";

export const NO_EXPORT = { files: null, lines: null };
export const NOT_COMPARED = { equal: false, lines: null };

interface Call {
  readonly folder: string;
  readonly home: string;
  readonly args: readonly string[];
}

function readLines({ folder, home }: Call): { readonly lines: readonly ExportedLine[] } | { readonly problems: readonly Problem[] } {
  const opened = openCopy({ folder, home });
  if (!opened.ok) return { problems: opened.problems };
  let lines: ReturnType<typeof opened.database.exportedLines>;
  let closing: Problem[];
  try {
    lines = opened.database.exportedLines();
  } finally {
    closing = opened.database.close();
  }
  if ("problems" in lines) return { problems: [...lines.problems, ...closing] };
  return closing.length > 0 ? { problems: closing } : { lines };
}

function writeExport(target: string, lines: readonly ExportedLine[]): number {
  const files = new Map<string, string[]>();
  for (const { project, kind, text } of lines) {
    const file = exportFile(project, kind);
    const held = files.get(file) ?? [];
    held.push(`${text}\n`);
    files.set(file, held);
  }
  createPrivate(dirname(target));
  // The export takes its name only when complete: a write that fails leaves no records behind.
  const partial = mkdtempSync(`${target}.partial-`);
  try {
    for (const [file, held] of files) {
      const path = join(partial, file);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, held.join(""), { flag: "wx", mode: 0o600 });
    }
    renameSync(partial, target);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return files.size;
}

export function runExport(call: Call): Outcome {
  const refused = (problems: readonly Problem[]): Outcome => ({ values: NO_EXPORT, text: "", problems });
  const read = readLines(call);
  if ("problems" in read) return refused(read.problems);
  const target = call.args[0] ?? "";
  const unsafe = exportTargetProblems(readDataPath(target, call.home), lstat(target) !== undefined, process.versions["sqlite"] ?? "0");
  if (unsafe.length > 0) return refused(unsafe);
  if (read.lines.length === 0) return refused([{ code: "EXPORT_EMPTY", message: "the copy has no record", line: 1 }]);
  const unnamed = exportNameProblems(read.lines);
  if (unnamed.length > 0) return refused(unnamed);
  const files = writeExport(target, read.lines);
  const lines = read.lines.length;
  return { values: { files, lines }, text: `files ${String(files)}, lines ${String(lines)}`, problems: [] };
}

function kindOf(stats: Stats): EntryKind {
  if (stats.isSymbolicLink()) return "link";
  if (stats.isFile()) return "file";
  return stats.isDirectory() ? "folder" : "other";
}

interface Exported {
  readonly records: (RecordLine & { readonly project: string; readonly kind: RecordKind })[];
  readonly problems: Problem[];
}

function readExportFile(path: string, project: string, name: string, { records, problems }: Exported): void {
  const entry = recordEntry(path, name, kindOf(lstatSync(path)));
  if ("problems" in entry) {
    problems.push(...entry.problems);
    return;
  }
  const { kind } = entry;
  const parsed = parseStateFile({ kind, path, bytes: readFileSync(path) });
  for (const problem of parsed.problems) problems.push(problem);
  if (parsed.lines.length === 0 && parsed.problems.length === 0) problems.push(unknownEntry(path));
  for (const line of parsed.lines) records.push({ ...line, project, kind });
}

function readExport(folder: string): Exported {
  const exported: Exported = { records: [], problems: [] };
  const stats = lstat(folder);
  if (stats === undefined) return exported;
  if (!stats.isDirectory()) {
    exported.problems.push(...projectEntryProblems(folder, "", kindOf(stats), 0));
    return exported;
  }
  for (const project of readdirSync(folder)) {
    const path = join(folder, project);
    const kind = kindOf(lstatSync(path));
    const names = kind === "folder" ? readdirSync(path) : [];
    const problems = projectEntryProblems(path, project, kind, names.length);
    exported.problems.push(...problems);
    if (problems.length === 0) for (const name of names) readExportFile(join(path, name), project, name, exported);
  }
  return exported;
}

export function runCompare({ folder, args }: Call): Outcome {
  const exported = readExport(entryPath(args[0] ?? ""));
  const sources = readSources(folder);
  if ("problems" in sources) return { values: NOT_COMPARED, text: "", problems: [...exported.problems, ...sources.problems] };
  const { records } = sources.content;
  const problems = [...exported.problems, ...compareLines(lineSets(exported.records), lineSets(records))];
  const equal = problems.length === 0;
  const lines = records.length;
  return { values: { equal, lines }, text: `${equal ? "equal" : "not equal"}, lines ${String(lines)}`, problems };
}
