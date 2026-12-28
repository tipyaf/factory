import { appendFileSync, existsSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitToMain,
  copyOf,
  core,
  dataFolder,
  documentOf,
  git,
  heldOf,
  type ImportDocument,
  type ImportedPair,
  importPair,
  importsOf,
  makeCheckout,
  makeHome,
  record,
  rowsOf,
  statePath,
  statusOf,
  withDatabase,
  writeList,
  writeProject,
  writeState,
} from "../../support/import-home.ts";

interface BadSource {
  readonly name: string;
  readonly code: string;
  /** Makes the bad source and gives its path. */
  readonly make: (pair: ImportedPair) => string;
  /** What the message must quote. */
  readonly quotes?: string;
}

const STATE = ".factory/state";
const homes: string[] = [];

async function importedPair(): Promise<ImportedPair> {
  const home = makeHome();
  homes.push(home);
  return importPair(home);
}

/** A sound checkout with a record, at main too. */
function sound(home: string, name: string): string {
  const checkout = makeCheckout(home, name, "gamma");
  writeState(checkout, "steps", [record(name)]);
  commitToMain(checkout);
  return checkout;
}

/** Moves a file or folder of the checkout out of it, and puts a symbolic link to it in its place. */
function linkAway(home: string, checkout: string, path: string): void {
  const target = join(home, `target-of-${basename(checkout)}`);
  renameSync(join(checkout, path), target);
  symlinkSync(target, join(checkout, path));
}

const BAD: readonly BadSource[] = [
  {
    name: "an unknown file on disk",
    code: "STATE_FILE_UNKNOWN",
    quotes: "events.jsonl",
    make: ({ home }) => {
      const checkout = sound(home, "unknown-disk");
      writeState(checkout, "events", [record("event")]);
      return checkout;
    },
  },
  {
    name: "an unknown file only at main",
    code: "STATE_FILE_UNKNOWN",
    quotes: "events.jsonl",
    make: ({ home }) => {
      const checkout = sound(home, "unknown-main");
      writeState(checkout, "events", [record("event")]);
      commitToMain(checkout);
      rmSync(join(checkout, statePath("events")));
      return checkout;
    },
  },
  {
    name: "a record file that is a link",
    code: "SOURCE_LINK",
    make: ({ home }) => {
      const checkout = sound(home, "link-file");
      linkAway(home, checkout, statePath("steps"));
      return checkout;
    },
  },
  {
    name: "a state folder that is a link on disk",
    code: "SOURCE_LINK",
    make: ({ home }) => {
      const checkout = sound(home, "link-state");
      linkAway(home, checkout, STATE);
      return checkout;
    },
  },
  {
    name: "a state folder that is a link only at main",
    code: "SOURCE_LINK",
    make: ({ home }) => {
      const checkout = sound(home, "link-main");
      linkAway(home, checkout, STATE);
      commitToMain(checkout);
      rmSync(join(checkout, STATE));
      writeState(checkout, "steps", [record("link-main")]);
      return checkout;
    },
  },
  {
    name: "a checkout reached through a link",
    code: "SOURCE_LINK",
    make: ({ home }) => {
      const link = join(home, "linked");
      symlinkSync(sound(home, "link-checkout"), link);
      return link;
    },
  },
  {
    name: "a linked worktree of a declared checkout",
    code: "SOURCE_WORKTREE",
    make: ({ home, one }) => {
      const worktree = join(home, "work", "plain-name");
      git(one, "worktree", "add", "--quiet", "--detach", worktree);
      return worktree;
    },
  },
  {
    name: "a folder below the top of a checkout",
    code: "SOURCE_NOT_TOP",
    make: ({ home }) => {
      const checkout = sound(home, "top");
      const below = join(checkout, "below");
      // The folder looks like a checkout of its own.
      writeProject(below, "gamma");
      writeState(below, "steps", [record("below")]);
      commitToMain(checkout);
      return below;
    },
  },
  { name: "a path that does not exist", code: "SOURCE_MISSING", make: ({ home }) => join(home, "work", "nowhere") },
  {
    name: "a checkout with no record",
    code: "SOURCE_EMPTY",
    make: ({ home }) => {
      const checkout = makeCheckout(home, "empty", "gamma");
      // A record file with no line is not a record.
      writeState(checkout, "steps", []);
      commitToMain(checkout);
      return checkout;
    },
  },
];

/** The values of an import that wrote the sound checkouts of a pair, which did not change. */
function unchangedValues(home: string): Omit<ImportDocument, "problems"> {
  return { added: 0, removed: 0, records: 4, epoch: String(rowsOf(home, "SELECT epoch FROM copy")[0]?.["epoch"]) };
}

/** What the copy holds, without the ids of checkouts and sources, which an import may write again. */
function heldValues(home: string): unknown {
  const paths = rowsOf(home, "SELECT path FROM checkouts ORDER BY path").map((row) => String(row["path"]));
  const { records, copy } = copyOf(home);
  return { records, copy, checkouts: paths.map((path) => heldOf(home, path)) };
}

/** Runs an import that finds problems and no change in the sound checkouts: the copy stays, and one `failed` row says how many problems there are and the first of them. */
async function expectRemembered(home: string, name: string): Promise<ImportDocument> {
  const [held, imports] = [heldValues(home), importsOf(home)];
  const run = await core(home, ["--json", "import"]);
  const document = documentOf(run);
  expect(run.status, name).toBe(1);
  expect(heldValues(home), name).toEqual(held);
  const after = importsOf(home);
  expect(after.slice(0, -1), name).toEqual(imports);
  const [first] = document.problems;
  const { result, problem_count, problem_code, problem_message } = after.at(-1) ?? {};
  expect({ result, problem_count, problem_code, problem_message }, name).toEqual({
    result: "failed",
    problem_count: document.problems.length,
    problem_code: first?.code,
    problem_message: first?.message,
  });
  return document;
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-4 an import refuses and remembers", () => {
  it("REQ-059/S-4/AC-3 a source that cannot be taken whole is refused and adds nothing, and the others are imported", async () => {
    const pair = await importedPair();
    for (const { name, code, make, quotes } of BAD) {
      writeList(dataFolder(pair.home), [pair.one, pair.two, make(pair)]);
      const { problems, ...values } = await expectRemembered(pair.home, name);
      expect(values, name).toEqual(unchangedValues(pair.home));
      expect(problems[0]?.code, name).toBe(code);
      if (quotes !== undefined) expect(problems[0]?.message, name).toContain(quotes);
    }
    // The refusals came from the bad sources: the list without them, and with a sound one, passes.
    writeList(dataFolder(pair.home), [pair.one, pair.two, sound(pair.home, "sound")]);
    const run = await core(pair.home, ["import"]);
    expect(run.status, run.stderr).toBe(0);
  });

  it("REQ-059/S-4/AC-4 a malformed line makes the status failed until an import succeeds again", async () => {
    const { home, one } = await importedPair();
    const epoch = rowsOf(home, "SELECT epoch FROM copy")[0]?.["epoch"];
    appendFileSync(join(one, statePath("steps")), "not json\nnor this\n");
    const { problems, ...values } = await expectRemembered(home, "two malformed lines");
    expect(values).toEqual(unchangedValues(home));
    expect(problems.map((problem) => problem.code)).toEqual(["RECORD_MALFORMED", "RECORD_MALFORMED"]);

    const failed = await core(home, ["--json", "status"]);
    const document = statusOf(failed);
    expect([failed.status, document.state, document.epoch]).toEqual([1, "failed", epoch]);
    expect(document.problems.map((problem) => problem.code)).toContain("COPY_IMPORT_FAILED");
    expect(document.lastImport).toEqual({ at: importsOf(home).at(-1)?.["at"], result: "failed", code: "RECORD_MALFORMED", message: problems[0]?.message });

    writeState(one, "steps", [record("a"), record("b")]);
    // The sources are sound again, but the last import still failed.
    expect(statusOf(await core(home, ["--json", "status"])).problems.map((problem) => problem.code)).toEqual(["COPY_IMPORT_FAILED"]);
    const again = await core(home, ["import"]);
    expect(again.status, again.stderr).toBe(0);
    const current = await core(home, ["--json", "status"]);
    expect([current.status, statusOf(current).state, statusOf(current).problems]).toEqual([0, "current", []]);
  });

  it("REQ-059/S-4/AC-4 a refusal of the list and a write that fails halfway are remembered too", async () => {
    const { home, one, two } = await importedPair();
    const before = copyOf(home);
    rmSync(join(dataFolder(home), "checkouts.yaml"));
    const list = await expectRemembered(home, "no list");
    expect(list.problems.map((problem) => problem.code)).toEqual(["LIST_MISSING"]);

    writeList(dataFolder(home), [one, two]);
    withDatabase(join(dataFolder(home), "factory.db"), (database) => {
      database.exec("CREATE TRIGGER stop BEFORE INSERT ON sightings BEGIN SELECT RAISE(ABORT, 'stop'); END;");
    });
    const write = await expectRemembered(home, "a failing insert");
    expect(write.problems.map((problem) => problem.code)).toEqual(["DATABASE_FAILED"]);
    expect(copyOf(home)).toEqual(before);
  });

  it("REQ-059/S-4/AC-3 a state folder whose name on disk has another case is taken whole or refused", async () => {
    const { home, one } = await importedPair();
    const folder = join(one, ".factory");
    // Two moves: a file system that ignores case can take a direct one for no change.
    renameSync(join(folder, "state"), join(folder, "moving"));
    renameSync(join(folder, "moving"), join(folder, "State"));
    appendFileSync(join(folder, "State", "steps.jsonl"), `${record("only-on-disk")}\n`);
    // Where case counts, `State` is another folder, which no import reads.
    const isStateFolder = existsSync(join(one, statePath("steps")));

    const run = await core(home, ["import"]);
    const { state } = statusOf(await core(home, ["--json", "status"]));
    const held = rowsOf(home, "SELECT line FROM records").some((row) => String(row["line"]).includes("only-on-disk"));
    const without = { imported: run.status === 0 && !held, current: state === "current" && !held };
    expect(without, run.stderr).toEqual({ imported: !isStateFolder, current: !isStateFolder });
  });
});
