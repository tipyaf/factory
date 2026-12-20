import { futimes } from "node:fs";
import { lstat, readdir, readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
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
  TAKEOVER,
  tokenAt,
  UNSAFE,
  withLeaseRepo,
  writeDated,
  type Clock,
  type Hooks,
  type LeaseRepo,
} from "../../support/schedule-lease.ts";

const futimesAsync = promisify(futimes);
const OTHER_TOKEN = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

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
  it("REQ-033/S-4/AC-5 a dead owner's lease and a silent owner's lease are taken over", async () => {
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

  it("REQ-033/S-4/AC-5 a live owner's fresh lease is kept", async () => {
    await withLeaseRepo(async (repo) => {
      if (!DARWIN) {
        await expectPlatformRefusal(repo);
        return;
      }
      const clock: Clock = { now: T };
      await mustAcquire(repo, hooksOf(clock, 4242));
      const before = await snapshot(repo.real);
      clock.now = T + 10_000;
      const second = await acquireLease(repo.root, hooksOf(clock, 4343, { isAlive: () => true }));
      expect(codesOf(problemsOf(second))).toEqual([HELD]);
      expect(await snapshot(repo.real)).toEqual(before);
    });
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
        const second = await acquireLease(repo.root, hooksOf({ now: T }, 4343, { host: () => "h1", isAlive }));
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

  it("REQ-033/S-4/AC-5 a takeover file is honoured while young and never broken when old", async () => {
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
 * A silent owner (alive, its lease 121 000 ms old) and a second contender whose hooks run `between` at one point of the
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
