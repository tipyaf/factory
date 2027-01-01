import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { takeLockIn } from "../../../src/state/held-lock.ts";
import { askTurn, holdTurn, says, turnIsFree, waitingLine, withTurnHome } from "../../support/machine-turn.ts";
import { endWithin } from "../../support/signals.ts";

// The configuration of the integration tests sets the marker, and these tests are about the wait.
Reflect.deleteProperty(process.env, "FX_MACHINE");

const UNKNOWN = "waiting for the machine turn: unknown holder";

describe("REQ-086/S-1 the turn of the machine", () => {
  it("REQ-086/S-1/AC-1 a second command names the holder, waits while it lives, and has the turn within 5 seconds of its death", async () => {
    await withTurnHome(async (world) => {
      const first = await holdTurn(world);
      const second = askTurn(world, "scripts/preflight.ts");
      await says(second, waitingLine(world, first));
      await sleep(1000);
      expect(second.output()).not.toContain("held");
      // Printed at once, then every 5 minutes only.
      expect(second.output().split("waiting for the machine turn").length - 1).toBe(1);

      const killed = performance.now();
      first.signal("SIGKILL");
      await says(second, "held");
      expect(performance.now() - killed).toBeLessThan(5000);
      expect(await turnIsFree(world.home)).toBe(false);
    });
  });

  it("REQ-086/S-1/AC-1 a holder without a record is an unknown holder, and the wait goes on", async () => {
    await withTurnHome(async (world) => {
      const lock = await takeLockIn(join(world.home, ".fx"), "machine-turn", 0);
      const second = askTurn(world, "scripts/preflight.ts");
      await says(second, UNKNOWN);
      await sleep(500);
      expect(second.output()).not.toContain("held");
      lock?.release();
      await says(second, "held");
    });
  });

  it("REQ-086/S-1/AC-1 a record that does not fit its form is an unknown holder, and the wait goes on", async () => {
    await withTurnHome(async (world) => {
      const first = await holdTurn(world);
      const folder = join(world.home, ".fx");
      const records: string[] = [];
      for (const name of await readdir(folder)) if ((await readFile(join(folder, name), "utf8")).includes(world.checkout)) records.push(join(folder, name));
      expect(records).toHaveLength(1);
      await writeFile(records[0] ?? "", JSON.stringify({ pid: "one", command: ["x"] }));

      const second = askTurn(world, "scripts/preflight.ts");
      await says(second, UNKNOWN);
      await sleep(500);
      expect(second.output()).not.toContain("held");
      first.signal("SIGKILL");
      await says(second, "held");
    });
  });

  it("REQ-086/S-1/AC-3 a command marked FX_MACHINE=skip or FX_AGENT_RUN=1 goes on at once, without the turn", async () => {
    await withTurnHome(async (world) => {
      await holdTurn(world);
      for (const env of [{ FX_MACHINE: "skip" }, { FX_AGENT_RUN: "1" }]) {
        const marked = askTurn(world, "scripts/preflight.ts", env);
        expect(await endWithin(marked, performance.now(), 10_000), JSON.stringify(env)).toEqual({ code: 0, signal: null });
        expect(marked.output().trim(), JSON.stringify(env)).toBe("no turn");
      }
      expect(await turnIsFree(world.home)).toBe(false);
    });
  });

  it("REQ-086/S-1/AC-3 another value of FX_MACHINE is no marker: the command waits", async () => {
    await withTurnHome(async (world) => {
      const first = await holdTurn(world);
      const other = askTurn(world, "scripts/preflight.ts", { FX_MACHINE: "1" });
      await says(other, waitingLine(world, first));
      expect(other.output()).not.toContain("no turn");
    });
  });
});
