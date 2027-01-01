import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { takeLockIn } from "../../../src/state/held-lock.ts";
import { MachineTurnError, takeMachineTurn } from "../../../src/state/machine-turn.ts";
import { askTurn, holdTurn, says, turnIsFree, waitingLine, withTurnHome } from "../../support/machine-turn.ts";
import { endWithin, until } from "../../support/signals.ts";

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

  it("REQ-086/S-1/AC-1 a wait names the holder again after each repeat time, and has the turn once the holder ends", async () => {
    await withTurnHome(async (world) => {
      const first = await holdTurn(world);
      const second = askTurn(world, "scripts/preflight.ts", {}, 300);
      await until("the holder is named three times", () => Promise.resolve(second.output().split(waitingLine(world, first)).length > 3 ? true : undefined));
      expect(second.output()).not.toContain("held");
      first.signal("SIGKILL");
      await says(second, "held");
    });
  });

  it("REQ-086/S-1/AC-1 a folder, a lock or a record that fails gives one error with the folder, the cause and the way on, and keeps no lock", async () => {
    await withTurnHome(async (world) => {
      const folder = join(world.home, ".fx");
      const ask = () => takeMachineTurn({ home: world.home, checkout: world.checkout, command: "x", env: {}, print: () => undefined });
      // A file or a folder in the place of the other: a refused permission would not stop the user root.
      const broken: readonly [string, string, () => Promise<unknown>][] = [
        ["the folder", "EEXIST", () => writeFile(folder, "")],
        ["the lock", "unable to open database file", () => mkdir(join(folder, "machine-turn.sqlite"), { recursive: true })],
        ["the record", "EISDIR", () => mkdir(join(folder, "machine-turn.json"), { recursive: true })],
      ];
      for (const [what, cause, breaks] of broken) {
        await breaks();
        const error = await ask().then(() => undefined, (reason: unknown) => reason);
        expect(error, what).toBeInstanceOf(MachineTurnError);
        for (const part of ["the turn of the machine", folder, cause, "FX_MACHINE=skip"]) expect((error as Error).message, what).toContain(part);
        if (what === "the record") expect(await turnIsFree(world.home)).toBe(true);
        await rm(folder, { recursive: true, force: true });
      }
    });
  });

  it("REQ-086/S-1/AC-1 a lock file that cannot be written, which locks nothing, gives nobody the turn", async () => {
    await withTurnHome(async (world) => {
      const folder = join(world.home, ".fx");
      (await takeLockIn(folder, "machine-turn", 0))?.release();
      await chmod(join(folder, "machine-turn.sqlite"), 0o444);
      const asked = takeMachineTurn({ home: world.home, checkout: world.checkout, command: "x", env: {}, print: () => undefined });
      if (process.getuid?.() === 0) {
        // The user root writes every file: its lock holds.
        const turn = await asked;
        expect(await turnIsFree(world.home)).toBe(false);
        await turn?.release();
      } else await expect(asked).rejects.toThrow(/EACCES.*machine-turn\.sqlite.*FX_MACHINE=skip/);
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
