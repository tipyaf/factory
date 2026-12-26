import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type AlertsDocument, alertsDocumentOf, series, times } from "../../support/alert-runs.ts";
import { commitToMain, core, dataFolder, makeCheckout, makeHome, MARKER, record, statePath, treeOf, writeState } from "../../support/import-home.ts";
import { lineOf, runRecord } from "../../support/read-records.ts";
import { importCheckouts, writeRequest, writeStack } from "../../support/spec-files.ts";

const TWELVE = times(12, 1);
const RUNS = [...series([...TWELVE, 4]), ...series([...TWELVE, 4, 1, 1, 1], { step: "red", from: 20 })];
const TOKEN = ["ghp", "e5F6".repeat(9)].join("_");
const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

/** A checkout of `alpha` whose runs give one active and one cleared cause. */
function alertingCheckout(home: string): string {
  const checkout = makeCheckout(home, "one", "alpha");
  writeStack(checkout, "alpha", "node-ts");
  writeRequest(checkout, "REQ-010", { files: 2, criteria: 3 });
  writeState(checkout, "runs", RUNS.map(lineOf));
  commitToMain(checkout);
  return checkout;
}

/** Adds a malformed line, then one that holds a secret: the first problem of the file is not the secret. */
function addSecret(checkout: string): void {
  appendFileSync(join(checkout, statePath("runs")), `${MARKER} is not json\n${record(TOKEN)}\n`);
}

function named({ causes }: AlertsDocument): string[] {
  return causes.map(({ cause, step, level, state }) => [cause, ...(step === undefined ? [] : [step]), level, state].join(" ")).sort();
}

/** The document of `core --json alerts`, which must exit 0. */
async function alerts(home: string, ...options: readonly string[]): Promise<AlertsDocument> {
  const run = await core(home, ["--json", "alerts", ...options]);
  expect(run.status, run.stdout + run.stderr).toBe(0);
  expect(run.stdout + run.stderr).not.toContain(MARKER);
  expect(run.stdout + run.stderr).not.toContain(TOKEN);
  const document = alertsDocumentOf(run);
  expect(document.problems).toEqual([]);
  return document;
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-072/S-4 core alerts", () => {
  it("REQ-072/S-4/AC-6 lists the active causes, then the secret of a partial import, quotes no record and writes nothing", async () => {
    const home = newHome();
    const one = alertingCheckout(home);
    const two = makeCheckout(home, "two", "beta");
    writeState(two, "runs", [lineOf(runRecord("REQ-010/S-1", 1))]);
    commitToMain(two);
    await importCheckouts(home, [one, two]);
    const before = treeOf(home);

    const first = await alerts(home);
    expect(named(first)).toEqual(["runs green immediate active"]);
    // The project `beta` has no spec file.
    expect(first.not_compared).toBe(1);
    const text = await core(home, ["alerts"]);
    expect(text.status, text.stderr).toBe(0);
    const refused = await core(home, ["alerts", "--since", "2026-12-01T00:00:00.000Z"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toMatch(/^USAGE \S/m);
    expect(treeOf(home)).toEqual(before);

    addSecret(one);
    const imported = await core(home, ["import"]);
    expect(imported.status).toBe(1);
    const broken = treeOf(home);
    expect(named(await alerts(home))).toEqual(["runs green immediate active", "secret-found immediate active"]);
    expect(treeOf(home)).toEqual(broken);
    for (const { stdout, stderr } of [text, refused, imported]) {
      expect(stdout + stderr).not.toContain(MARKER);
      expect(stdout + stderr).not.toContain(TOKEN);
    }
  });

  it("REQ-072/S-4/AC-6 the digest is read from a given time, and a time that is none is USAGE", async () => {
    const home = newHome();
    await importCheckouts(home, [alertingCheckout(home)]);
    expect(named(await alerts(home, "--digest", "--since", "2026-12-01T00:00:00.000Z"))).toEqual(["runs green immediate active", "runs red immediate cleared"]);
    expect(named(await alerts(home, "--digest", "--since", "2026-12-21T00:00:00.000Z"))).toEqual([]);

    const refused = await core(home, ["--json", "alerts", "--digest", "--since", "yesterday"]);
    expect([refused.status, alertsDocumentOf(refused).problems.map(({ code }) => code)]).toEqual([2, ["USAGE"]]);
  });

  it("REQ-072/S-4/AC-6 an import that copies nothing names its secret too, until a sound import", async () => {
    const home = newHome();
    const one = alertingCheckout(home);
    await importCheckouts(home, [one]);
    addSecret(one);
    expect((await core(home, ["import", "--data", dataFolder(home)])).status).toBe(1);
    expect(named(await alerts(home))).toEqual(["runs green immediate active", "secret-found immediate active"]);

    writeState(one, "runs", RUNS.map(lineOf));
    expect((await core(home, ["import"])).status).toBe(0);
    expect(named(await alerts(home))).toEqual(["runs green immediate active"]);
  });
});
