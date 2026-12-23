import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it } from "vitest";
import { MIGRATIONS } from "../../../src/db/migrations.ts";
import type { LiveRow } from "../../../src/rules/live.ts";
import { commitToMain, core, dataFolder, importPair, type ImportedPair, makeCheckout, makeHome, rowsOf, withDatabase, writeList, writeProject } from "../../support/import-home.ts";
import { endedPid, liveOf, liveRun, OLD_START, otherTablesOf, ownStart, withCopy, writeLive } from "../../support/live-home.ts";

const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

async function importedPair(): Promise<ImportedPair> {
  return await importPair(newHome());
}

function projectOf(home: string, checkout: string): number {
  const found = rowsOf(home, "SELECT path, project_id FROM checkouts").find((row) => row["path"] === checkout);
  return Number(found?.["project_id"]);
}

function namesOf(home: string): unknown[] {
  return rowsOf(home, "SELECT name FROM live_runs ORDER BY name").map((row) => row["name"]);
}

/** Each problem as its code and its path. */
function placesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${problem.code} ${problem.path ?? "without a path"}`).sort();
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-061/S-5 core live", () => {
  it("REQ-061/S-5/AC-3 copies the live runs of an imported checkout, and removes the row once the file is gone", async () => {
    const { home, one } = await importedPair();
    const waiting = makeCheckout(home, "waiting", "gamma");
    // The checkout with a problem comes first: it must not stop the other.
    writeList(dataFolder(home), [waiting, one]);
    const own = liveRun("fx-own", { process_start: await ownStart() });
    await writeLive(one, own);
    await writeLive(one, liveRun("fx-ended", { pid: await endedPid(), process_start: OLD_START }));
    await writeLive(waiting, liveRun("fx-waiting"));
    const before = otherTablesOf(home);

    const start = new Date().toISOString();
    const first = await core(home, ["live", "--json"]);
    const end = new Date().toISOString();
    const { live, removed, problems } = liveOf(first);
    expect([first.status, live, removed], first.stdout + first.stderr).toEqual([1, 1, 0]);
    expect(problems.map((problem) => problem.code)).toEqual(["LIVE_NOT_IMPORTED"]);
    expect(problems[0]?.message).toContain("core import");
    expect(JSON.stringify(problems[0])).toContain(waiting);

    const [row, ...others] = rowsOf(home, "SELECT * FROM live_runs");
    expect(others).toEqual([]);
    const { id, seen_at: seenAt, ...values } = row ?? {};
    expect(typeof id).toBe("number");
    expect(String(seenAt) >= start && String(seenAt) <= end, String(seenAt)).toBe(true);
    const { format, ...held } = own;
    expect(format).toBe(1);
    expect(values).toEqual({ ...held, company_id: "local", project_id: projectOf(home, one), checkout: one });

    rmSync(join(one, ".fx", "live", "fx-own.json"));
    const second = liveOf(await core(home, ["live", "--json"]));
    expect([second.live, second.removed]).toEqual([0, 1]);
    expect(namesOf(home)).toEqual([]);
    expect(otherTablesOf(home)).toEqual(before);

    // An import gives the checkout another project during a run: the one live file still has one row.
    writeList(dataFolder(home), [one]);
    await writeLive(one, own);
    expect(liveOf(await core(home, ["live", "--json"])).live).toBe(1);
    writeProject(one, "delta");
    commitToMain(one);
    const imported = await core(home, ["import", "--json"]);
    expect(imported.status, imported.stdout + imported.stderr).toBe(0);
    const third = liveOf(await core(home, ["live", "--json"]));
    expect(rowsOf(home, "SELECT name, key FROM live_runs JOIN projects ON projects.id = project_id ORDER BY key")).toEqual([{ name: "fx-own", key: "delta" }]);
    expect([third.live, third.problems]).toEqual([1, []]);
  });

  it("REQ-061/S-5/AC-3 refuses an absent and an outdated database, and creates or migrates nothing", async () => {
    const home = newHome();
    const [absent, outdated] = [join(home, "absent"), join(home, "outdated")];
    for (const folder of [absent, outdated]) {
      mkdirSync(folder, { mode: 0o700 });
      writeList(folder, [join(home, "work")]);
    }
    const file = join(outdated, "factory.db");
    writeFileSync(file, "", { mode: 0o600 });
    withDatabase(file, (database) => {
      database.exec(MIGRATIONS[0]?.sql ?? "");
    });

    for (const [folder, code] of [[absent, "DATABASE_MISSING"], [outdated, "SCHEMA_OUTDATED"]] as const) {
      const run = await core(home, ["live", "--json", "--data", folder]);
      expect(liveOf(run).problems.map((problem) => problem.code)).toEqual([code]);
      expect(run.status, code).toBe(1);
    }
    expect(readdirSync(absent)).toEqual(["checkouts.yaml"]);
    expect(withDatabase(file, (database) => database.prepare("PRAGMA user_version").get()?.["user_version"])).toBe(1);
    expect(existsSync(dataFolder(home))).toBe(false);
  });

  it("REQ-061/S-5/AC-3 copies the other checkouts when a live file has a time limit no integer column gives back, and works again once it is gone", async () => {
    const { home, one, two } = await importedPair();
    await writeLive(one, liveRun("fx-good"));
    const file = join(two, ".fx", "live", "fx-limit.json");
    mkdirSync(join(two, ".fx", "live"), { recursive: true, mode: 0o700 });
    const passes: unknown[] = [];
    for (const limit of [1.5, 1e18]) {
      writeFileSync(file, JSON.stringify(liveRun("fx-limit", { time_limit_ms: limit })), { mode: 0o600 });
      const { problems } = liveOf(await core(home, ["live", "--json"]));
      const names = namesOf(home);
      const copied = names.includes("fx-good");
      // The run is copied too, or a problem names its checkout.
      const told = names.includes("fx-limit") || problems.some((problem) => JSON.stringify(problem).includes(two));
      rmSync(file);
      const next = liveOf(await core(home, ["live", "--json"]));
      passes.push({ limit, copied, told, next: [next.live, next.problems] });
    }
    expect(passes).toEqual([1.5, 1e18].map((limit) => ({ limit, copied: true, told: true, next: [1, []] })));
  });

  it("REQ-061/S-5/AC-4 keeps the rows that may be alive when their files cannot be read, and removes the dead ones", async () => {
    const { home, one, two } = await importedPair();
    const [start, ended] = [await ownStart(), await endedPid()];
    const rowsFor = (checkout: string, name: string): LiveRow[] => {
      const base = {
        companyId: "local",
        projectId: projectOf(home, checkout),
        checkout,
        target: "REQ-010/S-1",
        step: "red",
        agent: "test-author",
        runner: "direct",
        startedAt: "2026-12-23T10:11:12.345Z",
        timeLimitMs: 2_700_000,
      } as const;
      return [
        { ...base, name: `${name}-own`, pid: process.pid, processStart: start },
        { ...base, name: `${name}-ended`, pid: ended, processStart: OLD_START },
      ];
    };
    const put = [...rowsFor(one, "one"), ...rowsFor(two, "two")];
    expect(withCopy(home, (database) => database.applyLive({ put, remove: [], at: "2026-12-23T10:12:00.000Z" }))).toEqual({ live: 4, removed: 0 });
    const invalid = join(one, ".fx", "live", "notes.json");
    mkdirSync(join(one, ".fx", "live"), { recursive: true, mode: 0o700 });
    writeFileSync(invalid, '{"note":"not a live run"}');
    rmSync(two, { recursive: true });

    const run = await core(home, ["live", "--json"]);
    const { live, removed, problems } = liveOf(run);
    expect([run.status, live, removed], run.stdout + run.stderr).toEqual([1, 2, 2]);
    expect(placesOf(problems)).toEqual([`LIVE_CHECKOUT_ABSENT ${two}`, `LIVE_RUN_INVALID ${one}`]);
    expect(namesOf(home)).toEqual(["one-own", "two-own"]);

    // Without the invalid file the first checkout can be read: the file of its row is gone.
    rmSync(invalid);
    const next = liveOf(await core(home, ["live", "--json"]));
    expect([next.live, next.removed, ...placesOf(next.problems)]).toEqual([1, 1, `LIVE_CHECKOUT_ABSENT ${two}`]);
    expect(namesOf(home)).toEqual(["two-own"]);
  });
});
