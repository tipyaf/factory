import type { Problem } from "@factory/kernel/src/spec/read.ts";

export interface DataPathEntry {
  readonly name: "folder" | "database" | "wal" | "shm";
  readonly path: string;
  readonly kind: "folder" | "file" | "other";
  readonly mode: number;
  readonly links: number;
}

export interface DataPathFacts {
  readonly folder: string;
  readonly home: string;
  readonly links: readonly string[];
  readonly gitAbove: string | null;
  readonly entries: readonly DataPathEntry[];
}

const MINIMUM_SQLITE = [3, 51, 3] as const;

function problem(code: string, message: string, path: string): Problem {
  return { code, message, line: 1, path };
}

function isTooOld(version: string): boolean {
  const parts = version.split(".").map(Number);
  for (const [index, minimum] of MINIMUM_SQLITE.entries()) {
    const part = parts[index] ?? 0;
    if (part !== minimum) return part < minimum;
  }
  return false;
}

export function isNormalizedAbsolute(path: string): boolean {
  const [root, ...parts] = path.split("/");
  return root === "" && parts.every((part) => part !== "" && part !== "." && part !== "..");
}

function entryProblems({ name, path, kind, mode, links }: DataPathEntry): Problem[] {
  const problems: Problem[] = [];
  const expected = name === "folder" ? "folder" : "file";
  if ((mode & 0o077) !== 0) problems.push(problem("DATA_PATH_MODE", `${path} is open to its group or to others`, path));
  if (kind !== expected) problems.push(problem("DATA_PATH_KIND", `${path} is not a ${expected === "file" ? "regular file" : "folder"}`, path));
  if (name !== "folder" && kind === "file" && links > 1) {
    problems.push(problem("DATA_PATH_HARD_LINK", `${path} has more than one name`, path));
  }
  return problems;
}

/** The reasons why the database may not be opened at this path with this SQLite version. */
export function dataPathProblems(facts: DataPathFacts, sqliteVersion: string): Problem[] {
  const { folder, home, links, gitAbove, entries } = facts;
  const problems: Problem[] = [];
  if (isTooOld(sqliteVersion)) {
    problems.push(problem("SQLITE_TOO_OLD", `SQLite ${sqliteVersion} is older than ${MINIMUM_SQLITE.join(".")}`, folder));
  }
  if (!isNormalizedAbsolute(folder) || !isNormalizedAbsolute(home) || !folder.startsWith(`${home}/`)) {
    problems.push(problem("DATA_PATH_OUTSIDE_HOME", `${folder} is not a normalized absolute path below ${home}`, folder));
  }
  for (const link of links) problems.push(problem("DATA_PATH_LINK", `${link} is a symbolic link`, link));
  if (gitAbove !== null) problems.push(problem("DATA_PATH_IN_GIT", `${gitAbove} is in a git working tree`, gitAbove));
  problems.push(...entries.flatMap(entryProblems));
  if (!entries.some((entry) => entry.name === "database")) {
    for (const { name, path } of entries) {
      if (name === "wal" || name === "shm") {
        problems.push(problem("DATABASE_SIDE_FILE", `${path} exists without its database`, path));
      }
    }
  }
  return problems;
}

/** An export folder is new and lies where a data folder may; the entries of a data folder do not apply to it. */
export function exportTargetProblems(facts: DataPathFacts, exists: boolean, sqliteVersion: string): Problem[] {
  const taken = exists ? [problem("EXPORT_EXISTS", `${facts.folder} exists already`, facts.folder)] : [];
  return [...taken, ...dataPathProblems({ ...facts, entries: [] }, sqliteVersion)];
}
