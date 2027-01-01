import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { takeLockIn } from "../../../src/state/held-lock.ts";
import { MachineTurnError, takeMachineTurn } from "../../../src/state/machine-turn.ts";
import { turnWaitLine } from "../../../src/story/schedule-lines.ts";
import { askTurn, HOLDER_COMMAND, holdTurn, says, turnIsFree, waitingLine, withTurnHome } from "../../support/machine-turn.ts";
import { endWithin, until, type RunningFx } from "../../support/signals.ts";

// The configuration of the integration tests sets the marker, and these tests are about the wait.
Reflect.deleteProperty(process.env, "FX_MACHINE");

const UNKNOWN = "waiting for the machine turn: unknown holder";

/** Kills the holder; `next` then has the turn within 5 seconds. */
async function takesOver(holder: RunningFx, next: RunningFx): Promise<void> {
  const killed = performance.now();
  holder.signal("SIGKILL");
  await says(next, "held");
  expect(performance.now() - killed).toBeLessThan(5000);
}

describe("REQ-086/S-1 the turn of the machine", () => {
  it("REQ-086/S-1/AC-1 each next command names the holder, waits while it lives whatever its record says, and has the turn within 5 seconds of its death", async () => {
    await withTurnHome(async (world) => {
      const record = join(world.home, ".fx", "machine-turn.json");
      const first = await holdTurn(world);
      const second = askTurn(world, "scripts/preflight.ts");
      await says(second, waitingLine(world, first));
      await sleep(1000);
      expect(second.output()).not.toContain("held");
      // Printed at once, then every 5 minutes only.
      expect(second.output().split("waiting for the machine turn").length - 1).toBe(1);
      await takesOver(first, second);
      expect(await turnIsFree(world.home)).toBe(false);

      // With a repeat time of 300 ms, the holder is named again and again.
      const third = askTurn(world, HOLDER_COMMAND, {}, 300);
      const namesSecond = `waiting for the machine turn: scripts/preflight.ts of ${world.checkout}, pid ${String(second.pid)}, since `;
      await until("the holder is named three times", () => Promise.resolve(third.output().split(namesSecond).length > 3 ? true : undefined));
      expect(third.output()).not.toContain("held");
      await takesOver(second, third);

      // A record that does not fit its form, then no record.
      await writeFile(record, JSON.stringify({ pid: "one", command: ["x"] }));
      const fourth = askTurn(world, "scripts/preflight.ts");
      await says(fourth, UNKNOWN);
      await sleep(500);
      expect(fourth.output()).not.toContain("held");
      await takesOver(third, fourth);
      await rm(record);
      const fifth = askTurn(world, "scripts/preflight.ts");
      await says(fifth, UNKNOWN);
      await sleep(500);
      expect(fifth.output()).not.toContain("held");
      await takesOver(fourth, fifth);

      // What the scheduler finds in the output of a stage that waits: its last whole line of a wait, once for each holder.
      const unit = { request: "REQ-010", stage: "acceptance" } as const;
      const [one = "", two = ""] = [second, third].map((waited) => waited.output().split("\n")[0]);
      const told = turnWaitLine(unit, second.output());
      expect(told).toBe(`REQ-010 acceptance is ${one}`);
      expect(turnWaitLine(unit, second.output(), told)).toBeUndefined();
      expect(turnWaitLine(unit, second.output() + third.output(), told)).toBe(`REQ-010 acceptance is ${two}`);
      for (const errors of ["", "held\n", one, `x ${one}\n`]) expect(turnWaitLine(unit, errors), errors).toBeUndefined();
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

  it("REQ-086/S-1/AC-3 when the folder, the lock or the record fails, a command gets one error that names FX_MACHINE=skip and keeps no lock, and a marked one goes on", async () => {
    await withTurnHome(async (world) => {
      const folder = join(world.home, ".fx");
      const lock = join(folder, "machine-turn.sqlite");
      const ask = (env: Readonly<Record<string, string>> = {}) => takeMachineTurn({ home: world.home, checkout: world.checkout, command: "x", env, print: () => undefined });
      // A file or a folder in the place of the other: a refused permission would not stop the user root.
      const broken: [string, string, () => Promise<unknown>][] = [
        ["the folder", "EEXIST", () => writeFile(folder, "")],
        ["the lock", "unable to open database file", () => mkdir(lock, { recursive: true })],
        ["the record", "EISDIR", () => mkdir(join(folder, "machine-turn.json"), { recursive: true })],
      ];
      // SQLite locks nothing in a file that it cannot write. The user root writes every file: its lock holds.
      if (process.getuid?.() !== 0) broken.push(["a lock file that cannot be written", "EACCES", async () => {
        (await takeLockIn(folder, "machine-turn", 0))?.release();
        await chmod(lock, 0o444);
      }]);
      for (const [what, cause, breaks] of broken) {
        await breaks();
        const error = await ask().then(() => undefined, (reason: unknown) => reason);
        expect(error, what).toBeInstanceOf(MachineTurnError);
        for (const part of ["the turn of the machine", folder, cause, "FX_MACHINE=skip"]) expect((error as Error).message, what).toContain(part);
        if (what === "the record") expect(await turnIsFree(world.home)).toBe(true);
        expect(await ask({ FX_MACHINE: "skip" }), what).toBeUndefined();
        await rm(folder, { recursive: true, force: true });
      }
    });
  });
});
