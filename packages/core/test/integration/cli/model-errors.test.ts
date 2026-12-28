import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { alertsDocumentOf, series, times } from "../../support/alert-runs.ts";
import { commitToMain, core, makeCheckout, makeHome, MARKER, type Run, treeOf, writeState } from "../../support/import-home.ts";
import { errorsOf } from "../../support/ledger-records.ts";
import { lineOf } from "../../support/read-records.ts";
import { importCheckouts, writeRequest, writeStack } from "../../support/spec-files.ts";

interface RatesDocument {
  readonly agents: readonly Readonly<Record<string, unknown>>[];
  readonly problems: readonly Problem[];
}

const homes: string[] = [];

/** Ten runs of the developer with this model, an hour before the clock that the command reads; the first `errors` failed. */
function tenRuns(requested_model: string, serial: number, errors: number) {
  const at = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const runs = series(times(10, 1), { serial, requested_model, at });
  return runs.map((run, index) => (index < errors ? { ...run, status: "error" as const } : run));
}

function ratesDocumentOf(run: Run): RatesDocument {
  try {
    return JSON.parse(run.stdout) as RatesDocument;
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-072/S-6 core errors --by-model", () => {
  it("REQ-072/S-6/AC-4 both commands name the faulty model, the digest and the ledger do not, and nothing is written", async () => {
    const home = makeHome();
    homes.push(home);
    const checkout = makeCheckout(home, "one", "alpha");
    writeStack(checkout, "alpha", "node-ts");
    writeRequest(checkout, "REQ-010", { files: 2, criteria: 3 });
    writeState(checkout, "runs", [...tenRuns("model-a", 1, 5), ...tenRuns("model-b", 2, 1)].map(lineOf));
    commitToMain(checkout);
    await importCheckouts(home, [checkout]);
    const before = treeOf(home);
    const sound = async (...args: readonly string[]): Promise<Run> => {
      const run = await core(home, args);
      expect(run.status, run.stdout + run.stderr).toBe(0);
      expect(run.stdout + run.stderr).not.toContain(MARKER);
      return run;
    };

    const figures = { agent: "developer", model: "model-a", runs: 10, errors: 5, rate: 0.5, replacement: "model-b" };
    expect(ratesDocumentOf(await sound("--json", "errors", "--by-model"))).toEqual({
      agents: [
        { ...figures, faulty: true, why: null },
        { agent: "developer", model: "model-b", runs: 10, errors: 1, rate: 0.1, faulty: false, replacement: null, why: null },
      ],
      problems: [],
    });
    const proposals = [{ code: "other-model", effect: "model model-b has a lower error rate for this agent" }];
    const cause = { cause: "model-errors", level: "immediate", state: "active", ...figures, proposals };
    expect(alertsDocumentOf(await sound("--json", "alerts")).causes).toEqual([cause]);
    expect(alertsDocumentOf(await sound("--json", "alerts", "--digest")).causes).toEqual([]);
    const { entries } = errorsOf(await sound("--json", "errors"));
    expect(entries.map(({ source }) => source)).toEqual(times(6, "run"));
    for (const command of [["errors", "--by-model"], ["alerts"]]) expect((await sound(...command)).stdout).toContain("model-a");

    const refused = await core(home, ["errors", "--by-model", "--open"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toMatch(/^USAGE \S/m);
    // The option is of this command alone.
    const other = await core(home, ["--json", "alerts", "--by-model"]);
    expect([other.status, alertsDocumentOf(other).problems.map(({ code }) => code)]).toEqual([2, ["USAGE"]]);
    expect(treeOf(home)).toEqual(before);
  });
});
