import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitToMain,
  copyOf,
  core,
  dataFolder,
  git,
  type ImportedPair,
  importPair,
  importsOf,
  makeHome,
  record,
  rowsOf,
  statePath,
  type StatusDocument,
  statusOf,
  write,
  writeProject,
} from "../../support/import-home.ts";

interface Outcome {
  readonly status: number | null;
  readonly document: StatusDocument;
  readonly codes: readonly string[];
  readonly output: string;
}

const LIMIT = "With no fetch, this commit can be behind GitHub.";
const homes: string[] = [];

async function importedPair(): Promise<ImportedPair> {
  const home = makeHome();
  homes.push(home);
  return importPair(home);
}

function mainOf(checkout: string): string {
  return git(checkout, "rev-parse", "refs/remotes/origin/main");
}

/** A folder where `core migrate` never ran. */
function emptyFolder(home: string): string {
  const folder = join(home, "no-database");
  mkdirSync(folder, { mode: 0o700 });
  return folder;
}

/** Runs `core --json status`, which must change no row. */
async function status(home: string, args: readonly string[] = [], env: Readonly<Record<string, string>> = {}): Promise<Outcome> {
  const before = { copy: copyOf(home), imports: importsOf(home) };
  const run = await core(home, ["--json", "status", ...args], env);
  expect({ copy: copyOf(home), imports: importsOf(home) }).toEqual(before);
  const document = statusOf(run);
  return { status: run.status, document, codes: document.problems.map((problem) => problem.code), output: run.stdout + run.stderr };
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-4 core status", () => {
  it("REQ-059/S-4/AC-5 a fresh copy is current, and a changed file or a moved main makes it stale", async () => {
    const fresh = await importedPair();
    const [commitOne, commitTwo] = [mainOf(fresh.one), mainOf(fresh.two)];
    const current = await status(fresh.home);
    expect(current.status, current.output).toBe(0);
    expect(current.document).toEqual({
      state: "current",
      epoch: rowsOf(fresh.home, "SELECT epoch FROM copy")[0]?.["epoch"],
      lastImport: { at: importsOf(fresh.home).at(-1)?.["at"], result: "done", code: null, message: null },
      checkouts: [
        { path: fresh.one, project: "alpha", importedCommit: commitOne, currentCommit: commitOne },
        { path: fresh.two, project: "beta", importedCommit: commitTwo, currentCommit: commitTwo },
      ],
      problems: [],
    });

    appendFileSync(join(fresh.one, statePath("steps")), `${record("later")}\n`);
    const changed = await status(fresh.home);
    expect([changed.status, changed.document.state, changed.codes]).toEqual([1, "stale", ["COPY_FILE_CHANGED"]]);

    const moved = await importedPair();
    const old = mainOf(moved.one);
    write(moved.one, "README.md", "a commit that changes no record\n");
    const now = commitToMain(moved.one);
    const stale = await status(moved.home);
    expect([stale.status, stale.document.state, stale.codes]).toEqual([1, "stale", ["COPY_MAIN_MOVED"]]);
    expect(stale.document.checkouts[0]).toEqual({ path: moved.one, project: "alpha", importedCommit: old, currentCommit: now });
  });

  it("REQ-059/S-4/AC-5 sources that a new import would refuse make the copy failed", async () => {
    const unknown = await importedPair();
    write(unknown.one, ".factory/state/notes.txt", "notes\n");
    const stray = await status(unknown.home);
    expect([stray.status, stray.document.state, stray.codes]).toEqual([1, "failed", ["STATE_FILE_UNKNOWN"]]);
    expect(stray.document.problems[0]?.message).toContain("notes.txt");

    const secret = await importedPair();
    const value = randomBytes(10).toString("hex");
    appendFileSync(join(secret.one, statePath("steps")), `${record(value)}\n`);
    const stored = await core(secret.home, ["import"]);
    expect(stored.status, stored.stderr).toBe(0);
    const held = await status(secret.home, [], { GH_TOKEN: value });
    expect([held.status, held.document.state, held.codes]).toEqual([1, "failed", ["RECORD_SECRET"]]);
    expect(held.output).not.toContain(value);

    const removed = await importedPair();
    const commit = mainOf(removed.two);
    rmSync(removed.two, { recursive: true });
    const missing = await status(removed.home);
    expect([missing.status, missing.document.state, missing.codes]).toEqual([1, "failed", ["SOURCE_MISSING"]]);
    expect(missing.document.checkouts[1]).toEqual({ path: removed.two, project: "beta", importedCommit: commit, currentCommit: null });

    const refused = await importedPair();
    const imported = mainOf(refused.one);
    write(refused.one, ".factory/project.yaml", "project: 3\n");
    const now = commitToMain(refused.one);
    writeProject(refused.one, "alpha");
    const invalid = await status(refused.home);
    expect([invalid.status, invalid.document.state, invalid.codes]).toEqual([1, "failed", ["PROJECT_ID_INVALID"]]);
    // The project file at main is refused, but the commit of main is known.
    const [shown] = invalid.document.checkouts;
    expect([shown?.path, shown?.importedCommit, shown?.currentCommit]).toEqual([refused.one, imported, now]);
  });

  it("REQ-059/S-4/AC-5 a data folder with no database is failed, and none is created", async () => {
    const { home } = await importedPair();
    const folder = emptyFolder(home);
    const absent = await status(home, ["--data", folder]);
    expect([absent.status, absent.document.state, absent.codes]).toEqual([1, "failed", ["DATABASE_MISSING"]]);
    expect([absent.document.epoch, absent.document.lastImport]).toEqual([null, null]);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("REQ-059/S-4/AC-6 the text output ends with the limit of a status without a fetch, with a database or without", async () => {
    const { home, one, two } = await importedPair();
    const current = await core(home, ["status", "--data", dataFolder(home)]);
    expect(current.status, current.stderr).toBe(0);
    for (const checkout of [one, two]) {
      expect(current.stdout).toContain(checkout);
      expect(current.stdout).toContain(mainOf(checkout));
    }
    const absent = await core(home, ["status", "--data", emptyFolder(home)]);
    expect(absent.status).toBe(1);
    expect(absent.stderr).toContain("DATABASE_MISSING");
    for (const run of [current, absent]) expect(run.stdout.split("\n").slice(-2)).toEqual([LIMIT, ""]);
  });
});
