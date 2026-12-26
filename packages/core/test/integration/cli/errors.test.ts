import { renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { commitToMain, core, makeCheckout, makeHome, MARKER, treeOf, write, writeState } from "../../support/import-home.ts";
import {
  COMMIT,
  correctionRecord,
  entryId,
  type ErrorsDocument,
  errorsOf,
  finding,
  type LedgerRecords,
  overrideRecord,
  recordedProblem,
} from "../../support/ledger-records.ts";
import { addRuns, gateRecord, lineOf, runCore, runRecord, stepRecord } from "../../support/read-records.ts";
import { importCheckouts, storyPath, storyText, writeRequest, writeStack } from "../../support/spec-files.ts";

const SMALL = { files: 2, criteria: 3 };
const homes: string[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

/** A checkout of `alpha` with these records and the story `S-1` of `REQ-010`; nothing is committed. */
function checkoutWith(home: string, name: string, records: LedgerRecords): string {
  const checkout = makeCheckout(home, name, "alpha");
  writeStack(checkout, "alpha", "node-ts");
  writeRequest(checkout, "REQ-010", SMALL);
  for (const [kind, made] of Object.entries(records) as [string, LedgerRecords["steps"]][]) writeState(checkout, kind, (made ?? []).map(lineOf));
  return checkout;
}

function addStory(checkout: string, id: string): void {
  write(checkout, storyPath("REQ-010", id), storyText("REQ-010", id, SMALL));
}

/** The document of `core --json errors`, which must exit 0, quote no free text and write nothing. */
async function errors(home: string, ...options: readonly string[]): Promise<ErrorsDocument> {
  const before = treeOf(home);
  const run = await core(home, ["--json", "errors", ...options]);
  expect(run.status, run.stdout + run.stderr).toBe(0);
  expect(run.stdout + run.stderr).not.toContain(MARKER);
  expect(treeOf(home)).toEqual(before);
  const document = errorsOf(run);
  expect(document.problems).toEqual([]);
  return document;
}

function named({ entries }: ErrorsDocument): string[][] {
  return entries.map(({ id, source, state }) => [id, source, state]);
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-072/S-5 core errors", () => {
  it("REQ-072/S-5/AC-5 lists the open errors with stable ids, then all of them, quotes no record and writes nothing", async () => {
    const home = newHome();
    const problems = [recordedProblem("SPEC_INVALID")];
    const refused = gateRecord("REQ-010/S-1", 1, { stage: "specs", result: "fail", problems });
    const naming = correctionRecord("REQ-010/S-1", 2, { commit: COMMIT, closes: entryId(refused) });
    const review = stepRecord("REQ-010/S-1", 3, "review", { findings: [finding("advisory")] });
    const diagnosis = { cause: "code", summary: `${MARKER} a summary` };
    const defect = stepRecord("REQ-010/S-2", 4, "defect", { kind: "stuck", problems: [recordedProblem("GREEN_CHECK_FAILED")], output: MARKER, diagnosis });
    const checkout = checkoutWith(home, "one", { gates: [refused], corrections: [naming], steps: [review, defect] });
    commitToMain(checkout);
    addStory(checkout, "S-2");
    await importCheckouts(home, [checkout]);

    const open = [[entryId(defect), "defect", "open"]];
    const first = await errors(home, "--open");
    expect(named(first)).toEqual(open);
    expect(first.advisory).toBe(1);
    expect(first.entries[0]).toMatchObject({ project: "alpha", target: "REQ-010/S-2", code: "GREEN_CHECK_FAILED", evidence: null });

    addRuns(checkout, [runRecord("REQ-010/S-1", 9)]);
    await runCore(home, "import");
    const again = await errors(home, "--open");
    expect(named(again)).toEqual(open);
    expect(again.advisory).toBe(1);

    const all = await errors(home);
    expect(named(all)).toEqual([[entryId(refused), "gate", "closed"], [entryId(review, 1), "finding", "advisory"], ...open]);
    expect(all.advisory).toBe(1);
    const text = await core(home, ["errors"]);
    expect(text.status, text.stderr).toBe(0);
    expect(text.stdout + text.stderr).not.toContain(MARKER);
  });

  it("REQ-072/S-5/AC-5 drops only a story that no main commit and no working tree has, in a request that is read", async () => {
    const home = newHome();
    const defects = ["REQ-010/S-1", "REQ-010/S-3", "REQ-010/S-4", "REQ-010/S-9", "REQ-9001/S-1"].map((target) => stepRecord(target, 1, "defect", { kind: "stuck" }));
    const one = checkoutWith(home, "one", { steps: defects, overrides: [overrideRecord("REQ-010/S-1", 2)] });
    addStory(one, "S-3");
    commitToMain(one);
    // `S-3` is at main only, `S-4` in the working tree of the second checkout only, and no checkout has `REQ-9001`.
    rmSync(join(one, storyPath("REQ-010", "S-3")));
    const two = checkoutWith(home, "two", { runs: [runRecord("REQ-010/S-1", 1)] });
    commitToMain(two);
    addStory(two, "S-4");
    await importCheckouts(home, [one, two]);

    const { entries, advisory } = await errors(home);
    expect(advisory).toBe(0);
    expect(entries.map(({ target, state }) => `${target ?? "none"} ${state}`).sort()).toEqual([
      "REQ-010/S-1 overridden",
      "REQ-010/S-3 open",
      "REQ-010/S-4 open",
      "REQ-010/S-9 dropped",
      "REQ-9001/S-1 open",
    ]);
    // The defects have one time, so their ids give the order.
    expect(entries.map(({ id }) => id)).toEqual(defects.map((record) => entryId(record)).sort());
  });

  it("REQ-066 drops no story of a checkout whose .factory is a link: a file outside it decides nothing", async () => {
    const home = newHome();
    const checkout = checkoutWith(home, "one", { steps: [stepRecord("REQ-010/S-9", 1, "defect", { kind: "stuck" })] });
    commitToMain(checkout);
    await importCheckouts(home, [checkout]);
    expect((await errors(home)).entries.map(({ state }) => state)).toEqual(["dropped"]);

    renameSync(join(checkout, ".factory"), join(home, "outside"));
    symlinkSync(join(home, "outside"), join(checkout, ".factory"));
    expect((await errors(home)).entries.map(({ target, state }) => [target, state])).toEqual([["REQ-010/S-9", "open"]]);
  });

  it("REQ-072/S-5/AC-5 --open is an option of this command alone, and an extra argument is USAGE", async () => {
    const home = newHome();
    const checkout = checkoutWith(home, "one", { runs: [runRecord("REQ-010/S-1", 1)] });
    commitToMain(checkout);
    await importCheckouts(home, [checkout]);
    expect((await errors(home, "--open")).entries).toEqual([]);
    for (const args of [["errors", "extra"], ["errors", "--open", "--open"], ["alerts", "--open"]]) {
      const run = await core(home, ["--json", ...args]);
      expect([run.status, errorsOf(run).problems.map(({ code }) => code)], args.join(" ")).toEqual([2, ["USAGE"]]);
    }
  });
});
