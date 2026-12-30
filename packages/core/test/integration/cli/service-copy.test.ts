import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { core, record, rowsOf, statePath, statusOf } from "../../support/import-home.ts";
import { addRecord, cleanServices, fxEvents, IDLE, isAlive, linesWith, namesOf, runsEnded, serviceHome, soon, startService } from "../../support/service-home.ts";

/** "Within the minute": the minute between two imports, and the time of one import on a busy computer. */
const COPY_MS = 80_000;

afterEach(cleanServices);

describe("REQ-074/S-7 the copy of core service", () => {
  it("REQ-074/S-7/AC-3 copies a new record within the minute while the scheduler runs, and leaves the scheduler alone", async () => {
    const home = await serviceHome({ answers: [IDLE], hold: true });
    const service = startService(home);
    await soon(service, () => { expect(namesOf(home)).toEqual(["start"]); });
    await pause(2_000);
    const added = performance.now();
    addRecord(home.one, "added");

    await soon(service, async () => {
      expect(rowsOf(home.home, "SELECT line FROM records").map((row) => row["line"]), service.output()).toContain(record("added"));
      expect(statusOf(await core(home.home, ["--json", "status"])).state).toBe("current");
    }, 1_000, COPY_MS);
    // The criterion promises this time, so the wait ends on it too (ADR-0076); here a copy that is there late fails.
    const copiedAfter = Math.round(performance.now() - added);
    expect(copiedAfter, `copied after ${String(copiedAfter)} ms`).toBeLessThan(COPY_MS);
    // The change started no second scheduler, and the first one still runs.
    expect(namesOf(home)).toEqual(["start"]);
    expect(isAlive(fxEvents(home)[0]?.pid ?? 0)).toBe(true);
    expect(isAlive(service.pid), service.output()).toBe(true);
  });

  it("REQ-074/S-7/AC-3 prints a refused import once and stays up", async () => {
    const home = await serviceHome({ answers: [IDLE] });
    const service = startService(home);
    await runsEnded(home, service, 1);
    appendFileSync(join(home.one, statePath("steps")), "not json\n");

    // A refused import is an import: it comes within the same promised time.
    await soon(service, () => { expect(service.output()).toContain("RECORD_MALFORMED"); }, 100, COPY_MS);
    await pause(5_000);
    expect(linesWith(service.output(), "RECORD_MALFORMED")).toHaveLength(1);
    expect(isAlive(service.pid), service.output()).toBe(true);
  });
});
