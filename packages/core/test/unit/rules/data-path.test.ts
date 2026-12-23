import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { dataPathProblems, type DataPathFacts } from "../../../src/rules/data-path.ts";

type Entry = DataPathFacts["entries"][number];

const HOME = "/home/user";
const FOLDER = "/home/user/.local/share/factory";
const DATABASE = `${FOLDER}/factory.db`;
const WAL = `${DATABASE}-wal`;
const SHM = `${DATABASE}-shm`;
const SQLITE = "3.51.3";

// A folder has several names on every file system (`.`, and `..` of its children): only files are held to one.
const ENTRIES: readonly Entry[] = [
  { name: "folder", path: FOLDER, kind: "folder", mode: 0o700, links: 3 },
  { name: "wal", path: WAL, kind: "file", mode: 0o600, links: 1 },
  { name: "shm", path: SHM, kind: "file", mode: 0o600, links: 1 },
  { name: "database", path: DATABASE, kind: "file", mode: 0o600, links: 1 },
];
const SAFE: DataPathFacts = { folder: FOLDER, home: HOME, links: [], gitAbove: null, entries: ENTRIES };

/** The safe facts with one entry changed. */
function withEntry(name: Entry["name"], change: Partial<Entry>): DataPathFacts {
  return { ...SAFE, entries: ENTRIES.map((entry) => (entry.name === name ? { ...entry, ...change } : entry)) };
}

/** The safe facts without the entries of these names. */
function without(...names: Entry["name"][]): DataPathFacts {
  return { ...SAFE, entries: ENTRIES.filter((entry) => !names.includes(entry.name)) };
}

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

function codes(facts: DataPathFacts, sqliteVersion = SQLITE): string[] {
  return codesOf(dataPathProblems(facts, sqliteVersion));
}

describe("REQ-059/S-1 dataPathProblems", () => {
  it("REQ-059/S-1/AC-1 safe facts give no problem from SQLite 3.51.3 on, and an older version is refused number by number", () => {
    expect(dataPathProblems(SAFE, "3.51.3")).toEqual([]);
    expect(dataPathProblems(SAFE, "3.100.0")).toEqual([]);
    expect(dataPathProblems({ ...SAFE, entries: [] }, SQLITE)).toEqual([]);
    expect(codes(SAFE, "3.51.2")).toEqual(["SQLITE_TOO_OLD"]);
    expect(codes(SAFE, "3.9.9")).toEqual(["SQLITE_TOO_OLD"]);
  });

  it("REQ-059/S-1/AC-1 a folder not strictly below home, or a path not absolute and normalized, is DATA_PATH_OUTSIDE_HOME", () => {
    const folders = [
      HOME,
      "/home/user2/factory",
      "/home",
      `${HOME}/../other/factory`,
      `${HOME}/data/../factory`,
      `${HOME}/./factory`,
      `${HOME}//factory`,
      `${FOLDER}/`,
      "user/factory",
    ];
    for (const folder of folders) {
      const problems = dataPathProblems({ ...SAFE, folder }, SQLITE);
      expect(codesOf(problems), folder).toEqual(["DATA_PATH_OUTSIDE_HOME"]);
      expect(problems[0]?.path, folder).toBe(folder);
    }
    for (const home of [`${HOME}/`, "/home/./user", "/home//user", "/home/other/../user", "home/user"]) {
      expect(codes({ ...SAFE, home }), home).toEqual(["DATA_PATH_OUTSIDE_HOME"]);
    }
  });

  it("REQ-059/S-1/AC-1 each unsafe link, git tree, mode, kind, second name or lone side file is one problem naming its path", () => {
    const cases: readonly { facts: DataPathFacts; code: string; path: string }[] = [
      { facts: { ...SAFE, links: [DATABASE] }, code: "DATA_PATH_LINK", path: DATABASE },
      { facts: { ...SAFE, gitAbove: FOLDER }, code: "DATA_PATH_IN_GIT", path: FOLDER },
      { facts: withEntry("folder", { mode: 0o750 }), code: "DATA_PATH_MODE", path: FOLDER },
      { facts: withEntry("folder", { mode: 0o701 }), code: "DATA_PATH_MODE", path: FOLDER },
      { facts: withEntry("database", { mode: 0o620 }), code: "DATA_PATH_MODE", path: DATABASE },
      { facts: withEntry("wal", { mode: 0o640 }), code: "DATA_PATH_MODE", path: WAL },
      { facts: withEntry("shm", { mode: 0o604 }), code: "DATA_PATH_MODE", path: SHM },
      { facts: withEntry("folder", { kind: "file", links: 1 }), code: "DATA_PATH_KIND", path: FOLDER },
      { facts: withEntry("database", { kind: "other" }), code: "DATA_PATH_KIND", path: DATABASE },
      { facts: withEntry("wal", { kind: "folder" }), code: "DATA_PATH_KIND", path: WAL },
      { facts: withEntry("database", { links: 2 }), code: "DATA_PATH_HARD_LINK", path: DATABASE },
      { facts: withEntry("shm", { links: 2 }), code: "DATA_PATH_HARD_LINK", path: SHM },
      { facts: without("database", "shm"), code: "DATABASE_SIDE_FILE", path: WAL },
      { facts: without("database", "wal"), code: "DATABASE_SIDE_FILE", path: SHM },
    ];
    for (const { facts, code, path } of cases) {
      const problems = dataPathProblems(facts, SQLITE);
      expect(codesOf(problems), `${code} ${path}`).toEqual([code]);
      expect(problems[0]?.path, code).toBe(path);
      expect(problems[0]?.line, code).toBe(1);
    }
  });
});
