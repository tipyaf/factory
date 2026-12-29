import { futimes } from "node:fs";
import { link, lstat, readdir, readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireLease } from "../../../src/loop/schedule-lock.ts";
import {
  codesOf,
  DARWIN,
  exists,
  HELD,
  hooksOf,
  LEASE,
  leaseText,
  makeSchedulerFolder,
  mustAcquire,
  PLATFORM,
  problemsOf,
  snapshot,
  T,
  tableOf,
  TAKEOVER,
  tokenAt,
  UNSAFE,
  withLeaseRepo,
  writeDated,
  type Clock,
  type Hooks,
  type LeaseRepo,
} from "../../support/schedule-lease.ts";

/** What happens right before and right after a file is moved away from a path (REQ-074/S-4). */
const moves = vi.hoisted(() => {
  const none = (): Promise<void> => Promise.resolve();
  const watch: { before: (from: string) => Promise<void>; after: (from: string) => Promise<void>; none: () => Promise<void> } = { before: none, after: none, none };
  return watch;
});

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const rename = async (from: string, to: string): Promise<void> => {
    await moves.before(from);
    await real.rename(from, to);
    await moves.after(from);
  };
  return { ...real, rename };
});

vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const moved = async (from: string, to: string): Promise<void> => {
    await moves.before(from);
    real.renameSync(from, to);
    await moves.after(from);
  };
  const rename = (from: string, to: string, done: (error: unknown) => void): void => {
    moved(from, to).then(() => { done(null); }, done);
  };
  return { ...real, rename };
});

const futimesAsync = promisify(futimes);
const OTHER_TOKEN = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const START = "Mon Dec 28 10:00:00 2026";
const OTHER_START = "Tue Dec 29 08:30:00 2026";

/** Elsewhere than macOS: a lease written by hand, a second `acquireLease` refused by the platform, the files as before. */
async function expectPlatformRefusal(repo: LeaseRepo): Promise<void> {
  await makeSchedulerFolder(repo.root);
  await writeDated(repo.root, LEASE, leaseText({ pid: 4242, host: "h1" }), T - 121_000);
  const before = await snapshot(repo.root);
  const result = await acquireLease(repo.root, hooksOf({ now: T }, 4343));
  expect(codesOf(problemsOf(result))).toEqual([PLATFORM]);
  expect(await snapshot(repo.root)).toEqual(before);
}

async function inodeOf(path: string): Promise<number> {
  return (await lstat(path)).ino;
}

async function pidAt(root: string): Promise<number> {
  return (JSON.parse(await readFile(join(root, LEASE), "utf8")) as { pid: number }).pid;
}

describe("acquireLease over a lease that exists", () => {
  it("REQ-033/S-4/AC-5 a dead owner's lease and the lease without a start time of a silent owner are taken over", async () => {
    const cases: readonly { readonly alive: boolean; readonly at: number }[] = [
      { alive: false, at: T + 1_000 },
      { alive: true, at: T + 121_000 },
    ];
    for (const { alive, at } of cases) {
      await withLeaseRepo(async (repo) => {
        if (!DARWIN) {
          await expectPlatformRefusal(repo);
          return;
        }
        const clock: Clock = { now: T };
        const owner = await mustAcquire(repo, hooksOf(clock, 4242));
        clock.now = at;
        const second = await acquireLease(repo.root, hooksOf(clock, 4343, { isAlive: () => alive }));
        expect(problemsOf(second)).toEqual([]);
        if (!second.ok) return;
        repo.leases.push(second.lease);
        expect(second.lease.token).not.toBe(owner.token);
        expect(await tokenAt(repo.real)).toBe(second.lease.token);
        expect(await pidAt(repo.real)).toBe(4343);
        expect(await exists(join(repo.real, TAKEOVER))).toBe(false);
      });
    }
  });

  it("REQ-033/S-4/AC-5 a live owner's lease is kept, fresh or silent for ten minutes", async () => {
    for (const age of [10_000, 600_000]) {
      await withLeaseRepo(async (repo) => {
        if (!DARWIN) {
          await expectPlatformRefusal(repo);
          return;
        }
        const clock: Clock = { now: T };
        const facts = tableOf({ 4242: START, 4343: OTHER_START });
        await mustAcquire(repo, hooksOf(clock, 4242, { facts }));
        const before = await snapshot(repo.real);
        clock.now = T + age;
        const second = await acquireLease(repo.root, hooksOf(clock, 4343, { isAlive: () => true, facts }));
        if (second.ok) repo.leases.push(second.lease);
        expect(codesOf(problemsOf(second)), String(age)).toEqual([HELD]);
        expect(problemsOf(second)[0]?.message).toContain("pid 4242");
        expect(await snapshot(repo.real)).toEqual(before);
      });
    }
  });

  it("REQ-033/S-4/AC-5 a lease of another host is not probed: held while fresh, taken over once silent", async () => {
    for (const age of [1_000, 121_000]) {
      await withLeaseRepo(async (repo) => {
        if (!DARWIN) {
          await expectPlatformRefusal(repo);
          return;
        }
        await makeSchedulerFolder(repo.root);
        await writeDated(repo.root, LEASE, leaseText({ token: OTHER_TOKEN, pid: 4242, host: "h2" }), T - age);
        const before = await snapshot(repo.real);
        const probed: number[] = [];
        const isAlive = (pid: number): boolean => {
          probed.push(pid);
          return false;
        };
        const second = await acquireLease(repo.root, hooksOf({ now: T }, 4343, { host: () => "h1", isAlive, facts: tableOf({ 4343: START }) }));
        expect(probed).toEqual([]);
        if (age === 1_000) {
          expect(codesOf(problemsOf(second))).toEqual([HELD]);
          expect(await snapshot(repo.real)).toEqual(before);
          return;
        }
        expect(problemsOf(second)).toEqual([]);
        if (second.ok) repo.leases.push(second.lease);
        expect(await pidAt(repo.real)).toBe(4343);
        expect(await tokenAt(repo.real)).not.toBe(OTHER_TOKEN);
      });
    }
  });

  it("REQ-033/S-4/AC-5 an empty or garbled lease is starting while fresh and taken over once silent", async () => {
    for (const text of ["", "not json"]) {
      for (const age of [1_000, 121_000]) {
        await withLeaseRepo(async (repo) => {
          if (!DARWIN) {
            await expectPlatformRefusal(repo);
            return;
          }
          await makeSchedulerFolder(repo.root);
          await writeDated(repo.root, LEASE, text, T - age);
          const before = await snapshot(repo.real);
          const second = await acquireLease(repo.root, hooksOf({ now: T }, 4343));
          if (age === 1_000) {
            const problems = problemsOf(second);
            expect(codesOf(problems)).toEqual([HELD]);
            expect(problems[0]?.message).toBe("a scheduler is starting here; its lease expires two minutes after its last change");
            expect(await snapshot(repo.real)).toEqual(before);
            return;
          }
          expect(problemsOf(second)).toEqual([]);
          if (second.ok) repo.leases.push(second.lease);
          expect(await pidAt(repo.real)).toBe(4343);
          expect(await exists(join(repo.real, TAKEOVER))).toBe(false);
        });
      }
    }
  });

  it("REQ-033/S-4/AC-5 a takeover file that names no writer is honoured while young and never broken when old", async () => {
    for (const age of [1_000, 11_000]) {
      await withLeaseRepo(async (repo) => {
        if (!DARWIN) {
          await expectPlatformRefusal(repo);
          return;
        }
        await makeSchedulerFolder(repo.root);
        await writeDated(repo.root, LEASE, leaseText({ pid: 4242, host: "h1" }), T - 121_000);
        await writeDated(repo.root, TAKEOVER, "", T - age);
        const before = await snapshot(repo.real);
        const second = await acquireLease(repo.root, hooksOf({ now: T }, 4343, { isAlive: () => false }));
        const problems = problemsOf(second);
        if (age === 1_000) {
          expect(codesOf(problems)).toEqual([HELD]);
          expect(problems[0]?.message).toBe("another scheduler is taking over the lease");
        } else {
          expect(codesOf(problems)).toEqual([UNSAFE]);
          expect(problems[0]?.message).toMatch(/^delete .*\.fx\/scheduler\/takeover once no scheduler runs$/);
        }
        expect(await snapshot(repo.real)).toEqual(before);
      });
    }
  });
});

/**
 * A silent owner (alive, its lease without a start time and 121 000 ms old) and a second contender whose hooks run `between` at one point of the
 * takeover. On a platform without the flag, the platform refusal and nothing created.
 */
async function contend(
  point: "afterLeaseRead" | "afterTakeoverLock",
  between: (repo: LeaseRepo, owner: Awaited<ReturnType<typeof mustAcquire>>, clock: Clock) => Promise<void>,
  then: (repo: LeaseRepo, second: Awaited<ReturnType<typeof acquireLease>>, owner: Awaited<ReturnType<typeof mustAcquire>>) => Promise<void>,
): Promise<void> {
  await withLeaseRepo(async (repo) => {
    if (!DARWIN) {
      await expectPlatformRefusal(repo);
      return;
    }
    const clock: Clock = { now: T };
    const owner = await mustAcquire(repo, hooksOf(clock, 4242));
    clock.now = T + 121_000;
    let calls = 0;
    const hook = async (): Promise<void> => {
      calls += 1;
      if (calls === 1) await between(repo, owner, clock);
    };
    const extra: Partial<Hooks> = point === "afterLeaseRead" ? { afterLeaseRead: hook } : { afterTakeoverLock: hook };
    const second = await acquireLease(repo.root, hooksOf(clock, 4343, { isAlive: () => true, ...extra }));
    if (second.ok) repo.leases.push(second.lease);
    expect(calls).toBeGreaterThan(0);
    await then(repo, second, owner);
  });
}

describe("two contenders for a stale lease", () => {
  it("REQ-033/S-4/AC-6 an owner that wakes and renews during the takeover keeps its lease", async () => {
    await contend(
      "afterTakeoverLock",
      async (_repo, owner, clock) => {
        await futimesAsync(owner.fd, clock.now / 1000, clock.now / 1000);
      },
      async (repo, second, owner) => {
        expect(codesOf(problemsOf(second))).toEqual([HELD]);
        expect(await inodeOf(join(repo.real, LEASE))).toBe(owner.ino);
        expect(await tokenAt(repo.real)).toBe(owner.token);
        expect(await exists(join(repo.real, TAKEOVER))).toBe(false);
      },
    );
  });

  it("REQ-033/S-4/AC-6 a lease replaced by another live owner's after the read is kept", async () => {
    let liveBefore: Record<string, string> = {};
    await contend(
      "afterLeaseRead",
      async (repo, _owner, clock) => {
        await unlink(join(repo.root, LEASE));
        await writeDated(repo.root, LEASE, leaseText({ token: OTHER_TOKEN, pid: 5555, host: "h1" }), clock.now);
        liveBefore = await snapshot(join(repo.real, ".fx/scheduler"));
      },
      async (repo, second) => {
        expect(codesOf(problemsOf(second))).toEqual([HELD]);
        expect(await tokenAt(repo.real)).toBe(OTHER_TOKEN);
        expect(await snapshot(join(repo.real, ".fx/scheduler"))).toEqual(liveBefore);
      },
    );
  });

  it("REQ-033/S-4/AC-6 a third contender that took over completely between the read and the takeover keeps the lease", async () => {
    let thirdToken = "";
    await contend(
      "afterLeaseRead",
      async (repo, _owner, clock) => {
        const third = await mustAcquire(repo, hooksOf(clock, 4444, { isAlive: () => true }));
        thirdToken = third.token;
      },
      async (repo, second) => {
        expect(thirdToken).toMatch(/^[0-9a-f]{32}$/);
        expect(codesOf(problemsOf(second))).toEqual([HELD]);
        expect(await readdir(join(repo.real, ".fx/scheduler"))).toEqual(["lease.json"]);
        expect(await tokenAt(repo.real)).toBe(thirdToken);
      },
    );
  });

  it("REQ-033/S-4/AC-6 a third contender that runs while the takeover file is held is refused and one lease is left", async () => {
    let thirdProblems: readonly { readonly code: string; readonly message: string }[] = [];
    await contend(
      "afterTakeoverLock",
      async (repo, _owner, clock) => {
        const third = await acquireLease(repo.root, hooksOf(clock, 4444, { isAlive: () => true }));
        if (third.ok) repo.leases.push(third.lease);
        thirdProblems = problemsOf(third);
      },
      async (repo, second) => {
        expect(codesOf(thirdProblems)).toEqual([HELD]);
        expect(thirdProblems[0]?.message).toBe("another scheduler is taking over the lease");
        expect(problemsOf(second)).toEqual([]);
        expect(await readdir(join(repo.real, ".fx/scheduler"))).toEqual(["lease.json"]);
        if (second.ok) expect(await tokenAt(repo.real)).toBe(second.lease.token);
      },
    );
  });

  it("REQ-033/S-4/AC-6 a lease removed during the takeover is simply created", async () => {
    await contend(
      "afterTakeoverLock",
      async (repo) => {
        await unlink(join(repo.root, LEASE));
      },
      async (repo, second) => {
        expect(problemsOf(second)).toEqual([]);
        expect(await pidAt(repo.real)).toBe(4343);
        expect(await exists(join(repo.real, TAKEOVER))).toBe(false);
      },
    );
  });

  it("REQ-033/S-4/AC-6 a lease swapped for a link during the takeover is refused and the outside file is kept", async () => {
    let outsideBefore: Record<string, string> = {};
    await contend(
      "afterTakeoverLock",
      async (repo) => {
        await writeFile(join(repo.outside, "lease.json"), leaseText({ pid: 4242, host: "h1" }));
        outsideBefore = await snapshot(repo.outside);
        await unlink(join(repo.root, LEASE));
        await symlink(join(repo.outside, "lease.json"), join(repo.root, LEASE));
      },
      async (repo, second) => {
        expect(codesOf(problemsOf(second))).toEqual([UNSAFE]);
        expect(await snapshot(repo.outside)).toEqual(outsideBefore);
        expect(await exists(join(repo.real, TAKEOVER))).toBe(false);
      },
    );
  });
});

/** The text of the `takeover` file while the process `pid`, started at `start`, holds it. */
async function takeoverOf(pid: number, start: string): Promise<string> {
  let text = "";
  await withLeaseRepo(async (repo) => {
    await makeSchedulerFolder(repo.root);
    await writeDated(repo.root, LEASE, leaseText({ pid: 4242, host: "h1" }), T - 121_000);
    const afterTakeoverLock = async (): Promise<void> => {
      text = await readFile(join(repo.root, TAKEOVER), "utf8");
    };
    await mustAcquire(repo, hooksOf({ now: T }, pid, { isAlive: () => false, facts: tableOf({ [pid]: start }), afterTakeoverLock }));
  });
  expect(text, "the takeover file names its writer").toContain(String(pid));
  expect(text).toContain(start);
  return text;
}

const WRITER = 4444;
const NEW_WRITER = 5555;

/** The lease of a dead owner and a `takeover` file of `text`, `age` old, met by the contender 4343 where the processes of `starts` live too. */
async function meetTakeover(
  text: string,
  age: number,
  starts: Readonly<Record<number, string>>,
  then: (repo: LeaseRepo, contend: () => ReturnType<typeof acquireLease>) => Promise<void>,
): Promise<void> {
  await withLeaseRepo(async (repo) => {
    await makeSchedulerFolder(repo.root);
    await writeDated(repo.root, LEASE, leaseText({ token: OTHER_TOKEN, pid: 4242, host: "h1" }), T - 121_000);
    await writeDated(repo.root, TAKEOVER, text, T - age);
    const table = { ...starts, 4343: START };
    const isAlive = (pid: number): boolean => pid in table;
    await then(repo, async () => {
      const result = await acquireLease(repo.root, hooksOf({ now: T }, 4343, { isAlive, facts: tableOf(table) }));
      if (result.ok) repo.leases.push(result.lease);
      return result;
    });
  });
}

describe("a takeover file that a process left", () => {
  afterEach(() => {
    moves.before = moves.none;
    moves.after = moves.none;
  });

  it("REQ-074/S-4/AC-3 the file of a dead writer, or of a pid used again, is cleared and the lease is taken", async () => {
    if (!DARWIN) {
      await withLeaseRepo(expectPlatformRefusal);
      return;
    }
    const text = await takeoverOf(WRITER, START);
    for (const starts of [{}, { [WRITER]: OTHER_START }]) {
      for (const age of [1_000, 11_000]) {
        await meetTakeover(text, age, starts, async (repo, contend) => {
          expect(problemsOf(await contend())).toEqual([]);
          expect(await pidAt(repo.real)).toBe(4343);
          expect(await readdir(join(repo.real, ".fx/scheduler"))).toEqual(["lease.json"]);
        });
      }
    }
  });

  it("REQ-074/S-4/AC-3 the file of a live writer is kept and the contender is refused as today", async () => {
    if (!DARWIN) {
      await withLeaseRepo(expectPlatformRefusal);
      return;
    }
    const text = await takeoverOf(WRITER, START);
    for (const [age, code] of [[1_000, HELD], [11_000, UNSAFE]] as const) {
      await meetTakeover(text, age, { [WRITER]: START }, async (repo, contend) => {
        const before = await snapshot(repo.real);
        expect(codesOf(problemsOf(await contend())), String(age)).toEqual([code]);
        expect(await snapshot(repo.real)).toEqual(before);
      });
    }
  });

  it("REQ-074/S-4/AC-3 a file put in place of the one that was judged is put back, never over a third one, and the contender is refused", async () => {
    if (!DARWIN) {
      await withLeaseRepo(expectPlatformRefusal);
      return;
    }
    const [dead, live] = [await takeoverOf(WRITER, START), await takeoverOf(NEW_WRITER, START)];
    for (const third of [false, true]) {
      await meetTakeover(dead, 11_000, { [NEW_WRITER]: START }, async (repo, contend) => {
        const path = join(repo.root, TAKEOVER);
        let kept = 0;
        let swaps = 0;
        // The judged file stays on the disk under another name, so that its inode is not given again.
        const put = async (): Promise<void> => {
          await writeDated(repo.root, TAKEOVER, live, T);
          kept = await inodeOf(path);
        };
        moves.before = async (from) => {
          if (!from.endsWith(TAKEOVER) || swaps > 0) return;
          swaps += 1;
          await link(path, join(repo.outside, "judged"));
          await unlink(path);
          await put();
        };
        moves.after = async (from) => {
          if (third && from.endsWith(TAKEOVER) && swaps === 1 && !(await exists(path))) await put();
        };
        const result = await contend();

        expect(swaps, "the takeover file was moved").toBe(1);
        expect(result.ok).toBe(false);
        expect([HELD, UNSAFE]).toContain(codesOf(problemsOf(result))[0]);
        expect(await inodeOf(path)).toBe(kept);
        expect(await readFile(path, "utf8")).toBe(live);
        expect(await tokenAt(repo.real)).toBe(OTHER_TOKEN);
      });
    }
    // A link put in its place is put back as a link: its target gains no second name.
    await meetTakeover(dead, 11_000, {}, async (repo, contend) => {
      const path = join(repo.root, TAKEOVER);
      const target = join(repo.outside, "target");
      await writeFile(target, "outside");
      let swaps = 0;
      moves.before = async (from) => {
        if (!from.endsWith(TAKEOVER) || swaps > 0) return;
        swaps += 1;
        await unlink(path);
        await symlink(target, path);
      };
      moves.after = moves.none;
      const result = await contend();

      expect(swaps, "the takeover file was moved").toBe(1);
      expect(result.ok).toBe(false);
      const left = { link: (await lstat(path)).isSymbolicLink(), names: (await lstat(target)).nlink, text: await readFile(target, "utf8") };
      expect(left).toEqual({ link: true, names: 1, text: "outside" });
      expect(await tokenAt(repo.real)).toBe(OTHER_TOKEN);
    });
  });
});
