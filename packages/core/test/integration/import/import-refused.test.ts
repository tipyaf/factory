import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it } from "vitest";
import {
  ALLOW_FILE,
  allowFile,
  commitToMain,
  copyOf,
  core,
  dataFolder,
  documentOf,
  git,
  heldOf,
  makeCheckout,
  makeHome,
  MARKER,
  record,
  rowsOf,
  statePath,
  withDatabase,
  write,
  writeList,
  writeProject,
  writeState,
} from "../../support/import-home.ts";

interface World {
  readonly home: string;
  /** Project `alpha`: the records a and b, and `local`, which is not on main; the kind `runs` too. */
  readonly one: string;
  /** Project `beta`. */
  readonly two: string;
}

interface Refusal {
  readonly name: string;
  /** The one checkout that the change breaks: the other is imported. Without it, nothing is written. */
  readonly broken?: "one" | "two";
  /** Changes the world after its first import and gives the expected problems, as `<code> <path>:<line>`, `<code>` or `ANY_CODE`. */
  readonly change: (world: World) => readonly string[];
  readonly also?: (world: World, problems: readonly Problem[]) => void;
}

/** What the copy held before the change. */
interface Before {
  readonly copy: ReturnType<typeof copyOf>;
  readonly epoch: unknown;
  readonly one: ReturnType<typeof heldOf>;
  readonly two: ReturnType<typeof heldOf>;
}

const TOKEN = ["ghp", "c3D4".repeat(9)].join("_");
const STEPS = statePath("steps");
/** Stands for one problem whose code the story leaves open. */
const ANY_CODE = "any code";
/** More problems than a call can take as arguments. */
const MANY = 150_000;
const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

/** Two checkouts of two projects, already imported. */
async function importedWorld(): Promise<World> {
  const home = newHome();
  const [one, two] = [makeCheckout(home, "one", "alpha"), makeCheckout(home, "two", "beta")];
  writeState(one, "steps", [record("a"), record("b")]);
  writeState(one, "runs", [record("a run")]);
  writeState(two, "steps", [record("a")]);
  commitToMain(one);
  commitToMain(two);
  writeState(one, "steps", [record("a"), record("b"), record("local")]);
  for (const args of [["migrate"], ["import"]]) {
    if (args[0] === "import") writeList(dataFolder(home), [one, two]);
    const run = await core(home, args);
    expect(run.status, run.stderr).toBe(0);
  }
  expect(rowsOf(home, "SELECT count(*) AS n FROM records")).toEqual([{ n: 5 }]);
  return { home, one, two };
}

/** The copy after an import of the sound checkout alone, whose records did not change. */
function expectOthersImported(world: World, { name, broken, before }: { readonly name: string; readonly broken: "one" | "two"; readonly before: Before }): void {
  const sound = world[broken === "one" ? "two" : "one"];
  expect(heldOf(world.home, world[broken]), name).toEqual(before[broken]);
  expect(copyOf(world.home)["records"], name).toEqual(before.copy["records"]);
  expect(rowsOf(world.home, "SELECT epoch FROM copy"), name).toEqual([{ epoch: before.epoch }]);
  expect(heldOf(world.home, sound)["checkouts"]?.[0]?.["main_commit"], name).toBe(git(sound, "rev-parse", "refs/remotes/origin/main"));
}

/** The import, in both forms of output, keeps the copy of a broken checkout, says why and shows no record and no secret. */
async function expectRefused({ name, broken, change, also }: Refusal): Promise<void> {
  const world = await importedWorld();
  const copy = copyOf(world.home);
  const before: Before = { copy, epoch: copy["copy"]?.[0]?.["epoch"], one: heldOf(world.home, world.one), two: heldOf(world.home, world.two) };
  const expected = change(world);
  const json = await core(world.home, ["--json", "import"]);
  const { problems, ...values } = documentOf(json);
  const shown = problems.map(({ code, path, line }) => {
    if (expected.some((item) => item.startsWith(`${code} `))) return `${code} ${String(path)}:${String(line)}`;
    return expected.includes(ANY_CODE) && !expected.includes(code) ? ANY_CODE : code;
  });
  // Compared first, so that a failure on a long list stays readable.
  const codes = [...new Set(problems.map(({ code }) => code))];
  expect({ status: json.status, problems: shown.length }, `${name}: ${codes.join(" ")}`).toEqual({ status: 1, problems: expected.length });
  expect(shown.sort(), name).toEqual([...expected].sort());
  expect(values, name).toEqual(
    broken === undefined ? { added: null, removed: null, records: null, epoch: null } : { added: 0, removed: 0, records: 5, epoch: before.epoch },
  );
  const text = await core(world.home, ["import"]);
  expect([json.status, text.status], name).toEqual([1, 1]);
  for (const code of codes) expect(text.stderr, name).toContain(code);
  const output = json.stdout + json.stderr + text.stdout + text.stderr;
  expect(output, name).not.toContain(TOKEN);
  expect(output, name).not.toContain(MARKER);
  also?.(world, problems);
  if (broken === undefined) expect(copyOf(world.home), name).toEqual(copy);
  else expectOthersImported(world, { name, broken, before });
}

function append(checkout: string, text: string): void {
  appendFileSync(join(checkout, STEPS), text);
}

/** Makes `origin/main` of the checkout a partial clone without the blob of its steps, whose remote writes `marker`. */
function loseBlob(checkout: string, marker: string): void {
  const blob = git(checkout, "rev-parse", `refs/remotes/origin/main:${STEPS}`);
  const settings = {
    "core.repositoryformatversion": "1",
    "extensions.partialClone": "origin",
    "remote.origin.promisor": "true",
    "remote.origin.url": `ext::touch ${marker}`,
    "protocol.ext.allow": "always",
  };
  for (const [name, value] of Object.entries(settings)) git(checkout, "config", name, value);
  rmSync(join(checkout, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
  // The trap works: git alone runs the command of the remote.
  expect(() => git(checkout, "cat-file", "blob", blob)).toThrow();
  expect(existsSync(marker), "plain git runs the command").toBe(true);
  rmSync(marker);
}

/** Overwrites the first page of the table `imports`, so that SQLite cannot read it. */
function damageImports(file: string): void {
  const [root, size] = withDatabase(file, (database) => {
    database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const page = database.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'imports'").get()?.["rootpage"];
    return [Number(page), Number(database.prepare("PRAGMA page_size").get()?.["page_size"])] as const;
  });
  const bytes = readFileSync(file);
  bytes.fill(0xee, (root - 1) * size, root * size);
  writeFileSync(file, bytes);
}

const SOURCES: readonly Refusal[] = [
  {
    name: "a half-written line and a secret in another checkout",
    change: ({ one, two }) => {
      append(one, record("half").slice(0, -20));
      append(two, `${record(TOKEN)}\n`);
      return [`RECORD_MALFORMED ${join(one, STEPS)}:4`, `RECORD_SECRET ${join(two, STEPS)}:2`];
    },
  },
  {
    name: "a secret allowed only by an uncommitted file and by another project",
    broken: "one",
    change: ({ one, two }) => {
      append(one, `${record(TOKEN)}\n`);
      write(one, ALLOW_FILE, allowFile(TOKEN));
      write(two, ALLOW_FILE, allowFile(TOKEN));
      commitToMain(two);
      return [`RECORD_SECRET ${join(one, STEPS)}:4`];
    },
  },
  {
    name: "a record file with no read permission",
    broken: "one",
    change: ({ one }) => {
      chmodSync(join(one, STEPS), 0o000);
      return [`SOURCE_UNREADABLE ${join(one, STEPS)}:1`];
    },
  },
  {
    name: "a missing blob in a partial clone",
    broken: "one",
    change: ({ home, one }) => {
      loseBlob(one, join(home, "marker"));
      return [`SOURCE_UNREADABLE ${one}@origin/main:${STEPS}:1`];
    },
    also: ({ home }) => {
      expect(existsSync(join(home, "marker")), "the import ran the command of the remote").toBe(false);
    },
  },
  {
    name: "an allow file with one fault, for two kinds of records",
    broken: "one",
    change: ({ one }) => {
      write(one, ALLOW_FILE, allowFile(TOKEN, "too short"));
      commitToMain(one);
      return [`SECRET_ALLOW_INVALID ${one}@origin/main:${ALLOW_FILE}:1`];
    },
    also: ({ one }, problems) => {
      expect(problems[0]?.message.startsWith(`${one}: `), problems[0]?.message).toBe(true);
    },
  },
  {
    name: "a secret under an unknown tag of the working project.yaml",
    broken: "two",
    change: ({ one, two }) => {
      appendFileSync(join(one, ".factory/project.yaml"), `other: !custom ${TOKEN}\n`);
      append(two, "not json\n");
      return [`RECORD_MALFORMED ${join(two, STEPS)}:2`];
    },
  },
  {
    name: "a file with very many malformed lines",
    broken: "one",
    change: ({ one }) => {
      // Every line ends with a carriage return.
      writeFileSync(join(one, STEPS), `${record("a")}\r\n`.repeat(MANY));
      return Array.from({ length: MANY }, (_, index) => `RECORD_MALFORMED ${join(one, STEPS)}:${String(index + 1)}`);
    },
  },
  {
    name: "a file with very many secrets",
    broken: "one",
    change: ({ one }) => {
      writeFileSync(join(one, STEPS), `${record(TOKEN)}\n`.repeat(MANY));
      return Array.from({ length: MANY }, (_, index) => `RECORD_SECRET ${join(one, STEPS)}:${String(index + 1)}`);
    },
  },
];

const PLACES: readonly Refusal[] = [
  {
    name: "no origin/main",
    broken: "one",
    change: ({ one }) => {
      git(one, "update-ref", "-d", "refs/remotes/origin/main");
      return ["MAIN_UNREADABLE"];
    },
  },
  {
    name: "a working project.yaml that names another main branch",
    broken: "one",
    change: ({ one }) => {
      git(one, "update-ref", "refs/remotes/origin/develop", "refs/remotes/origin/main");
      writeProject(one, "alpha", "develop");
      return ["MAIN_BRANCH_MISMATCH"];
    },
  },
  {
    name: "a main branch name that is a secret (REQ-060, verify-pr-207 L-2)",
    broken: "one",
    change: ({ one }) => {
      writeProject(one, "alpha", TOKEN);
      return [`MAIN_UNREADABLE ${join(one, ".factory/project.yaml")}:1`];
    },
    also: ({ home }) => {
      expect(JSON.stringify([rowsOf(home, "SELECT * FROM imports"), rowsOf(home, "SELECT * FROM checkouts")])).not.toContain(TOKEN);
    },
  },
  {
    name: "a main branch name that holds a NUL character, and a malformed line in another checkout",
    change: ({ one, two }) => {
      write(one, ".factory/project.yaml", 'project:\n  id: alpha\n  repositories:\n    - { main_branch: "a\\0b" }\n');
      append(two, "not json\n");
      return [ANY_CODE, `RECORD_MALFORMED ${join(two, STEPS)}:2`];
    },
    also: ({ one }, problems) => {
      const other = problems.find(({ code }) => code !== "RECORD_MALFORMED");
      expect(`${String(other?.path)} ${String(other?.message)}`).toContain(one);
    },
  },
  {
    name: "a git configuration that git cannot parse",
    broken: "one",
    change: ({ one }) => {
      appendFileSync(join(one, ".git", "config"), "[broken\n");
      return ["SOURCE_UNREADABLE"];
    },
  },
  {
    name: "no checkouts.yaml",
    change: ({ home }) => {
      rmSync(join(dataFolder(home), "checkouts.yaml"));
      return ["LIST_MISSING"];
    },
  },
  {
    name: "checkouts.yaml as a symbolic link",
    change: ({ home }) => {
      const list = join(dataFolder(home), "checkouts.yaml");
      renameSync(list, join(home, "list.yaml"));
      symlinkSync(join(home, "list.yaml"), list);
      return ["SOURCE_LINK"];
    },
  },
];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-059/S-3 core import refused", () => {
  it("REQ-059/S-3/AC-5 a record that is malformed, secret or unreadable is refused, and only a checkout without one is imported", async () => {
    for (const refusal of SOURCES) await expectRefused(refusal);
  });

  it("REQ-059/S-3/AC-5 a main commit that cannot be trusted stops the import of its checkout, and such a list that of all", async () => {
    for (const refusal of PLACES) await expectRefused(refusal);
  });

  it("REQ-059/S-3/AC-5 a write that fails halfway is undone, and a database at version 0 gets no table", async () => {
    await expectRefused({
      name: "a failing insert into sightings",
      change: ({ home, one }) => {
        withDatabase(join(dataFolder(home), "factory.db"), (database) => {
          database.exec(`CREATE TRIGGER stop BEFORE INSERT ON sightings BEGIN SELECT RAISE(ABORT, '${MARKER}'); END;`);
        });
        writeState(one, "steps", [record("a"), record("b"), record("added")]);
        return ["DATABASE_FAILED"];
      },
    });
    await expectRefused({
      name: "a damaged imports table",
      change: ({ home }) => {
        damageImports(join(dataFolder(home), "factory.db"));
        return ["DATABASE_FAILED"];
      },
    });

    const home = newHome();
    const folder = join(home, "empty");
    const checkout = makeCheckout(home, "one", "alpha");
    writeState(checkout, "steps", [record("a")]);
    commitToMain(checkout);
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, "factory.db"), "", { mode: 0o600 });
    writeList(folder, [checkout]);
    const run = await core(home, ["--json", "import", "--data", folder]);
    expect(documentOf(run).problems.map((problem) => problem.code)).toEqual(["SCHEMA_OUTDATED"]);
    expect(run.status).toBe(1);
    const objects = withDatabase(join(folder, "factory.db"), (database) => database.prepare("SELECT name FROM sqlite_schema").all());
    expect(objects).toEqual([]);
  });
});
