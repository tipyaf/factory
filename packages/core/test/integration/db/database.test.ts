import { fork, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../src/db/database.ts";
import type { OpenOrder, OpenReport } from "../../support/open-when-told.ts";

type OpenResult = ReturnType<typeof openDatabase>;
type CoreDatabase = Extract<OpenResult, { ok: true }>["database"];

const CHILD = join(import.meta.dirname, "..", "..", "support", "open-when-told.ts");
const SETTINGS = {
  foreign_keys: 1,
  trusted_schema: 0,
  journal_mode: "wal",
  secure_delete: 1,
  busy_timeout: 5000,
  synchronous: 2,
  cell_size_check: 1,
  mmap_size: 0,
};

const homes: string[] = [];

/** A fresh empty home, by its real path: the temporary folder of macOS is reached through a symbolic link. */
function newHome(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "core-home-")));
  homes.push(home);
  return home;
}

function mode(path: string): number {
  return lstatSync(path).mode & 0o777;
}

/** Makes a private folder, with its missing parents. */
function privateFolder(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

/** Writes a file with exactly this mode, whatever the umask. */
function writeWithMode(path: string, text: string, bits: number): void {
  writeFileSync(path, text);
  chmodSync(path, bits);
}

/** Every entry below `folder`: its kind, its mode, and its bytes or the target of its link. */
function snapshot(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .sort()
    .map((name) => {
      const path = join(folder, name);
      const stat = lstatSync(path);
      const bits = mode(path).toString(8);
      if (stat.isSymbolicLink()) return `${name} link ${readlinkSync(path)}`;
      if (stat.isDirectory()) return `${name} folder ${bits}`;
      return `${name} file ${bits} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`;
    });
}

function opened(result: OpenResult): CoreDatabase {
  if (!result.ok) throw new Error(`the open was refused: ${JSON.stringify(result.problems)}`);
  return result.database;
}

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

function refused(result: OpenResult): readonly Problem[] {
  if (result.ok) {
    result.database.close();
    throw new Error("the open was not refused");
  }
  return result.problems;
}

/** Opens with a node:sqlite that ignores `defensive`, as it does an unknown option; gives the connections made. */
async function openWithoutDefensive(options: Parameters<typeof openDatabase>[0]): Promise<{ result: OpenResult; connections: readonly DatabaseSync[] }> {
  const connections: DatabaseSync[] = [];
  class Undefended extends DatabaseSync {
    constructor(...[path, settings]: ConstructorParameters<typeof DatabaseSync>) {
      super(path, { ...settings, defensive: false });
      connections.push(this);
    }

    override enableDefensive(): void {
      // Ignored, like the option.
    }
  }
  vi.resetModules();
  vi.doMock("node:sqlite", async (original) => ({ ...(await original<typeof import("node:sqlite")>()), DatabaseSync: Undefended }));
  try {
    const fresh = await import("../../../src/db/database.ts");
    return { result: fresh.openDatabase(options), connections };
  } finally {
    vi.doUnmock("node:sqlite");
    vi.resetModules();
  }
}

/** The next message of the child; an exit before it is an error that holds what the child wrote. */
async function nextMessage(child: ChildProcess, stderr: () => string): Promise<unknown> {
  const stop = new AbortController();
  try {
    return await Promise.race([
      once(child, "message", { signal: stop.signal }).then(([message]: unknown[]) => message),
      once(child, "close", { signal: stop.signal }).then(([code]: unknown[]) => {
        throw new Error(`the child ended with ${String(code)}: ${stderr()}`);
      }),
    ]);
  } finally {
    stop.abort();
  }
}

/** Opens the database of `folder` in `count` processes at the same moment. */
async function openAtOnce(folder: string, home: string, count: number): Promise<OpenReport[]> {
  const children = Array.from({ length: count }, () => {
    const child = fork(CHILD, [], { execArgv: [], silent: true });
    let text = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    return { child, stderr: () => text };
  });
  try {
    await Promise.all(children.map(({ child, stderr }) => nextMessage(child, stderr)));
    const order: OpenOrder = { folder, home, at: Date.now() + 30 };
    return await Promise.all(
      children.map(async ({ child, stderr }) => {
        const report = nextMessage(child, stderr);
        child.send(order);
        return (await report) as OpenReport;
      }),
    );
  } finally {
    for (const { child } of children) child.kill("SIGKILL");
  }
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-1 openDatabase", () => {
  it("REQ-059/S-1/AC-2 a new database is private, has the required settings and opens again", async () => {
    const home = newHome();
    const folder = join(home, ".local", "share", "factory");
    const file = join(folder, "factory.db");
    const umask = process.umask(0o022);
    try {
      const database = opened(openDatabase({ folder, home, create: true }));
      try {
        for (const path of [join(home, ".local"), join(home, ".local", "share"), folder]) expect(mode(path), path).toBe(0o700);
        const reader = new DatabaseSync(file);
        try {
          reader.prepare("SELECT count(*) AS n FROM sqlite_schema").get();
          for (const path of [file, `${file}-wal`, `${file}-shm`]) expect(mode(path), path).toBe(0o600);
        } finally {
          reader.close();
        }
        expect({ ...database.settings() }).toEqual(SETTINGS);
      } finally {
        database.close();
      }
      opened(openDatabase({ folder, home, create: false })).close();

      const { result, connections } = await openWithoutDefensive({ folder, home, create: false });
      expect(connections.length).toBeGreaterThan(0);
      if (result.ok) result.database.close();
      expect(result.ok ? [] : codesOf(result.problems)).toEqual(["DATABASE_SETTING"]);
      expect(connections.filter((connection) => connection.isOpen)).toEqual([]);
    } finally {
      process.umask(umask);
    }
  });

  it("REQ-059/S-1/AC-2 without create an absent database is DATABASE_MISSING and nothing is created", () => {
    const home = newHome();
    const absent = join(home, ".local", "share", "factory");
    expect(codesOf(refused(openDatabase({ folder: absent, home, create: false })))).toEqual(["DATABASE_MISSING"]);
    expect(readdirSync(home)).toEqual([]);

    const empty = privateFolder(join(home, "factory"));
    expect(codesOf(refused(openDatabase({ folder: empty, home, create: false })))).toEqual(["DATABASE_MISSING"]);
    expect(snapshot(home)).toEqual(["factory folder 700"]);
  });

  it("REQ-059/S-1/AC-2 the open database exposes neither the node:sqlite handle nor a statement", () => {
    const home = newHome();
    const database = opened(openDatabase({ folder: join(home, "factory"), home, create: true }));
    try {
      const fields = Reflect.ownKeys(database).map((key) => Reflect.get(database, key) as unknown);
      const exposed = [...fields, database.settings()].filter((value) => value instanceof DatabaseSync || value instanceof StatementSync);
      expect(exposed).toEqual([]);
    } finally {
      database.close();
    }
  });

  it("REQ-059/S-1/AC-3 an unsafe data path is refused and everything on disk is left as it is", () => {
    const cases: readonly { name: string; code: string; prepare: (home: string) => string }[] = [
      {
        name: "a data folder below a symbolic link",
        code: "DATA_PATH_LINK",
        prepare: (home) => {
          symlinkSync(privateFolder(join(home, "real")), join(home, "link"));
          return join(home, "link", "factory");
        },
      },
      {
        name: "a factory.db that is a symbolic link to a file",
        code: "DATA_PATH_LINK",
        prepare: (home) => {
          const folder = privateFolder(join(home, "factory"));
          writeWithMode(join(home, "target.db"), "", 0o600);
          symlinkSync(join(home, "target.db"), join(folder, "factory.db"));
          return folder;
        },
      },
      {
        name: "a factory.db that is a symbolic link to nothing",
        code: "DATA_PATH_LINK",
        prepare: (home) => {
          const folder = privateFolder(join(home, "factory"));
          symlinkSync(join(home, "absent.db"), join(folder, "factory.db"));
          return folder;
        },
      },
      {
        name: "a factory.db with a second hard link",
        code: "DATA_PATH_HARD_LINK",
        prepare: (home) => {
          const folder = privateFolder(join(home, "factory"));
          writeWithMode(join(folder, "factory.db"), "", 0o600);
          linkSync(join(folder, "factory.db"), join(home, "second.db"));
          return folder;
        },
      },
      {
        name: "a factory.db of mode 0644",
        code: "DATA_PATH_MODE",
        prepare: (home) => {
          const folder = privateFolder(join(home, "factory"));
          writeWithMode(join(folder, "factory.db"), "", 0o644);
          return folder;
        },
      },
      {
        name: "a data folder inside a git working tree",
        code: "DATA_PATH_IN_GIT",
        prepare: (home) => {
          privateFolder(join(home, "project", ".git"));
          return privateFolder(join(home, "project", "data", "factory"));
        },
      },
    ];
    for (const { name, code, prepare } of cases) {
      const home = newHome();
      const folder = prepare(home);
      const before = snapshot(home);
      const problems = refused(openDatabase({ folder, home, create: true }));
      expect(codesOf(problems), name).toContain(code);
      expect(snapshot(home), name).toEqual(before);
    }
  });

  it("REQ-059/S-1/AC-3 bytes that are not a database are DATABASE_FAILED with the numeric SQLite code only", () => {
    const home = newHome();
    const folder = privateFolder(join(home, "factory"));
    writeWithMode(join(folder, "factory.db"), "these bytes are no SQLite file\n".repeat(200), 0o600);
    const before = snapshot(home);
    const problems = refused(openDatabase({ folder, home, create: true }));
    expect(codesOf(problems)).toEqual(["DATABASE_FAILED"]);
    // 26 is SQLITE_NOTADB; its text is "file is not a database".
    expect(problems[0]?.message).toMatch(/\b26\b/);
    expect(problems[0]?.message).not.toMatch(/not a database/i);
    expect(snapshot(home)).toEqual(before);
  });

  it("REQ-059/S-1/AC-3 a factory.db of one byte and a data folder below a link that loops are refused and left as they are", () => {
    const byteHome = newHome();
    const byteFolder = privateFolder(join(byteHome, "factory"));
    writeWithMode(join(byteFolder, "factory.db"), "x", 0o600);
    const loopHome = newHome();
    symlinkSync("loop", join(loopHome, "loop"));

    const before = [snapshot(byteHome), snapshot(loopHome)];
    const byte = openDatabase({ folder: byteFolder, home: byteHome, create: true });
    if (byte.ok) byte.database.close();
    const loop = openDatabase({ folder: join(loopHome, "loop", "factory"), home: loopHome, create: true });
    if (loop.ok) loop.database.close();

    // Soft, so that one refusal that is missing does not hide the other.
    expect.soft(byte.ok ? [] : codesOf(byte.problems), "one byte").toEqual(["DATABASE_FAILED"]);
    expect.soft(byte.ok ? "" : byte.problems[0]?.message, "one byte").toMatch(/\b26\b/);
    expect.soft(loop.ok ? [] : codesOf(loop.problems), "a link that loops").toContain("DATA_PATH_LINK");
    expect.soft([snapshot(byteHome), snapshot(loopHome)]).toEqual(before);
  });

  it("REQ-059/S-1/AC-4 three processes that open each of 20 new databases at once all succeed in WAL mode", async () => {
    const reports: OpenReport[] = [];
    for (let round = 0; round < 20; round += 1) {
      const home = newHome();
      reports.push(...(await openAtOnce(privateFolder(join(home, "factory")), home, 3)));
    }
    expect(reports).toEqual(Array.from({ length: 60 }, () => ({ ok: true, codes: [], journalMode: "wal" })));
  });

  it("REQ-059/S-1/AC-4 a lock that outlives the 5 second wait is DATABASE_BUSY, not a thrown error", () => {
    const home = newHome();
    const folder = privateFolder(join(home, "factory"));
    const file = join(folder, "factory.db");
    writeWithMode(file, "", 0o600);
    const holder = new DatabaseSync(file);
    try {
      holder.exec("CREATE TABLE held (id INTEGER)");
      holder.exec("BEGIN EXCLUSIVE");
      const start = performance.now();
      const problems = refused(openDatabase({ folder, home, create: false }));
      expect(codesOf(problems)).toEqual(["DATABASE_BUSY"]);
      expect(performance.now() - start).toBeGreaterThan(4_500);
    } finally {
      holder.close();
    }
  });
});
