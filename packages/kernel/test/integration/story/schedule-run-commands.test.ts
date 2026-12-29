import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listCommands } from "../../../src/loop/schedule-children.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import { exists, makeSchedulerFolder, type ReadFacts, snapshot, tableOf } from "../../support/schedule-lease.ts";
import { COMMANDS, fakePorts, type Harness, iso, requestOf, withRunRepo } from "../../support/schedule-run.ts";
import type { StoryRepo } from "../../support/story-repo.ts";

const PERSON_PID = 4242;
const ENTRY = `${COMMANDS}/${String(PERSON_PID)}.json`;
const WAITING = "waiting for pid 4242 (request run REQ-010)";

function entryText(scheduled: boolean): string {
  return JSON.stringify({ pid: PERSON_PID, startedAt: iso(Date.now()), command: "request run REQ-010", scheduled });
}

/** REQ-010 and REQ-011 ready for `build`, ceiling 8, and `.fx/scheduler/commands` (mode 0700) made by the test. */
async function withCommandsRepo(fn: (repo: StoryRepo) => Promise<void>): Promise<void> {
  await withRunRepo(
    async (repo) => {
      await makeSchedulerFolder(repo.root);
      await mkdir(join(repo.root, COMMANDS), { mode: 0o700 });
      await fn(repo);
    },
    { others: ["REQ-011"], ceiling: 8 },
  );
}

/** Ports whose children exit 0 at once and change nothing; `isAlive` of the person's pid as `alive` says. */
function ports(root: string, alive: (calls: number) => boolean): Harness {
  let calls = 0;
  return fakePorts(root, {
    hooks: {
      isAlive: (pid) => {
        if (pid !== PERSON_PID) return true;
        calls += 1;
        return alive(calls);
      },
    },
    onSpawn: (child) => {
      child.end({ exit: 0 });
    },
  });
}

function sleptBeforeFirstStart(h: Harness): number {
  const first = h.spawns[0]?.at ?? Infinity;
  return h.sleeps.filter((item) => item.at < first).length;
}

describe("runSchedule: a command of a person", () => {
  it("REQ-033/S-9/AC-8 a live command of a person holds every unit back until its pid is gone", async () => {
    await withCommandsRepo(async ({ root }) => {
      await writeFile(join(root, ENTRY), entryText(false), { mode: 0o600 });
      let aliveAnswers = 0;
      const h = ports(root, (calls) => {
        aliveAnswers = calls;
        return calls <= 3;
      });
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(aliveAnswers).toBeGreaterThan(3);
      expect(h.lines.filter((line) => line === WAITING)).toHaveLength(1);
      expect(sleptBeforeFirstStart(h)).toBeGreaterThan(0);
      for (const item of h.sleeps) expect(item.ms).toBeLessThanOrEqual(1000);
      expect(h.spawns.map((call) => requestOf(call.argv)).sort()).toEqual(["REQ-010", "REQ-011"]);
      expect(result.ended.map((unit) => unit.reason)).toEqual(["no-progress", "no-progress"]);
      expect(result.outcome).toBe("idle");
      expect(scheduleExit(result)).toBe(1);
    });
  });

  it("REQ-033/S-9/AC-8 an entry of the scheduler's own child is ignored", async () => {
    await withCommandsRepo(async ({ root }) => {
      await writeFile(join(root, ENTRY), entryText(true), { mode: 0o600 });
      const h = ports(root, () => true);
      await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.spawns.map((call) => requestOf(call.argv)).sort()).toEqual(["REQ-010", "REQ-011"]);
      expect(sleptBeforeFirstStart(h)).toBe(0);
      expect(h.lines).not.toContain(WAITING);
    });
  });

  it("REQ-033/S-9/AC-8 an entry whose pid is dead is removed and ignored", async () => {
    await withCommandsRepo(async ({ root }) => {
      await writeFile(join(root, ENTRY), entryText(false), { mode: 0o600 });
      const h = ports(root, () => false);
      await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.spawns.map((call) => requestOf(call.argv)).sort()).toEqual(["REQ-010", "REQ-011"]);
      expect(sleptBeforeFirstStart(h)).toBe(0);
      expect(await exists(join(root, ENTRY))).toBe(false);
    });
  });

  it("REQ-033/S-9/AC-8 an entry that is a link to an outside file refuses the run and touches nothing outside", async () => {
    await withCommandsRepo(async ({ root }) => {
      const outside = await mkdtemp(join(tmpdir(), "fx-outside-"));
      try {
        await writeFile(join(outside, "4242.json"), entryText(false), { mode: 0o600 });
        await symlink(join(outside, "4242.json"), join(root, ENTRY));
        const before = await snapshot(outside);
        const h = ports(root, () => true);
        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        expect(h.spawns).toEqual([]);
        expect(result.problems.map((item) => item.code)).toContain("SCHEDULE_LOCK_UNSAFE");
        expect(result.outcome).toBe("refused");
        expect(scheduleExit(result)).toBe(1);
        expect(await snapshot(outside)).toEqual(before);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  it("REQ-074/S-4/AC-4 the command of a pid used again is removed, and only the one whose start time matches is waited for", async () => {
    await withCommandsRepo(async ({ root }) => {
      const [start, reused] = ["Mon Dec 28 10:00:00 2026", 4343];
      const text = (pid: number): string => JSON.stringify({ ...(JSON.parse(entryText(false)) as Record<string, unknown>), pid, start });
      const reusedEntry = `${COMMANDS}/${String(reused)}.json`;
      await writeFile(join(root, ENTRY), text(PERSON_PID), { mode: 0o600 });
      await writeFile(join(root, reusedEntry), text(reused), { mode: 0o600 });
      // The person's command ends after three sleeps; the process that got the other pid never does, within reason.
      const h: Harness = fakePorts(root, {
        hooks: {
          isAlive: (pid) => (pid === PERSON_PID ? h.sleeps.length < 3 : h.sleeps.length < 50),
          facts: () => tableOf({ ...(h.sleeps.length < 3 ? { [PERSON_PID]: start } : {}), [reused]: "Tue Dec 29 08:30:00 2026" })(),
        },
        onSpawn: (child) => {
          child.end({ exit: 0 });
        },
      });
      await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.lines.filter((line) => line.startsWith("waiting for pid"))).toEqual([WAITING]);
      expect(sleptBeforeFirstStart(h)).toBeGreaterThanOrEqual(3);
      expect(sleptBeforeFirstStart(h)).toBeLessThan(50);
      expect(await exists(join(root, reusedEntry))).toBe(false);
      expect(h.spawns.map((call) => requestOf(call.argv)).sort()).toEqual(["REQ-010", "REQ-011"]);
    });
  });

  it("REQ-074/S-4/AC-4 a file that a live command writes while the process table is read is kept, and the file of a dead child is removed", async () => {
    await withCommandsRepo(async ({ root }) => {
      const [oldStart, start] = ["Mon Dec 28 10:00:00 2026", "Tue Dec 29 08:30:00 2026"];
      const text = (startedAs: string, scheduled: boolean): string =>
        JSON.stringify({ ...(JSON.parse(entryText(scheduled)) as Record<string, unknown>), start: startedAs });
      const path = join(root, ENTRY);
      const live = text(start, false);
      await writeFile(path, text(oldStart, false), { mode: 0o600 });
      let swaps = 0;
      // The process that got the pid is an `fx` too: it replaces the old file by its own.
      const facts: ReadFacts = async () => {
        if (swaps === 0) {
          swaps += 1;
          await unlink(path);
          await writeFile(path, live, { mode: 0o600 });
        }
        return tableOf({ [PERSON_PID]: start })();
      };
      await listCommands(root, process.getuid?.() ?? 0, () => true, facts);
      expect(swaps, "the process table was read").toBe(1);
      expect.soft(await readFile(path, "utf8").catch(() => "removed"), "the file of the live command").toBe(live);

      // A child ended by SIGKILL removes nothing itself.
      await writeFile(path, text(oldStart, true), { mode: 0o600 });
      const h = ports(root, () => false);
      await runSchedule(root, h.options(), h.ports, h.print);
      expect.soft(await exists(path), "the file of the dead child").toBe(false);
      expect(h.lines).not.toContain(WAITING);
    });
  });
});
