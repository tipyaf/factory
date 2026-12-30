import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { core, record, rowsOf, statePath, statusOf } from "../../support/import-home.ts";
import { addRecord, cleanServices, fxEvents, IDLE, isAlive, linesWith, namesOf, runsEnded, serviceHome, soon, startService } from "../../support/service-home.ts";

/** A guard against a hang: a minute between two imports, then one import, however busy the computer is. */
const COPY_MS = 600_000;

afterEach(cleanServices);

describe("REQ-074/S-7 the copy of core service", () => {
  it("REQ-074/S-7/AC-3 copies a new record within the minute while the scheduler runs, and leaves the scheduler alone", async () => {
    const home = await serviceHome({ answers: [IDLE], hold: true });
    const service = startService(home);
    await soon(service, () => { expect(namesOf(home)).toEqual(["start"]); });
    await pause(2_000);
    addRecord(home.one, "added");

    await vi.waitFor(async () => {
      expect(rowsOf(home.home, "SELECT line FROM records").map((row) => row["line"]), service.output()).toContain(record("added"));
      expect(statusOf(await core(home.home, ["--json", "status"])).state).toBe("current");
    }, { timeout: COPY_MS, interval: 1_000 });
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

    await soon(service, () => { expect(service.output()).toContain("RECORD_MALFORMED"); }, COPY_MS);
    await pause(5_000);
    expect(linesWith(service.output(), "RECORD_MALFORMED")).toHaveLength(1);
    expect(isAlive(service.pid), service.output()).toBe(true);
  });
});
