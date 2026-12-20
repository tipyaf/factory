import { chmod, link, mkdir, readFile, rename, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  acquireLease,
  clearStop,
  readLease,
  releaseLease,
  renewLease,
  requestStop,
  stopRequested,
} from "../../../src/loop/schedule-lock.ts";
import {
  codesOf,
  DARWIN,
  exists,
  expectModifiedAt,
  HELD,
  hooksOf,
  LEASE,
  leaseText,
  LOST,
  makeSchedulerFolder,
  modeOf,
  mustAcquire,
  notSupported,
  PLATFORM,
  PLATFORM_MESSAGE,
  problemsOf,
  snapshot,
  STOP,
  T,
  tokenAt,
  UNSAFE,
  withLeaseRepo,
  writeDated,
  type Clock,
  type Hooks,
  type LeaseRepo,
} from "../../support/schedule-lease.ts";

const OUTSIDE_LEASE = leaseText({ token: "00112233445566778899aabbccddeeff", pid: 4242, host: "h1" });

/** Puts a file holding a valid lease and a folder with one file in the outside folder. */
async function fillOutside(repo: LeaseRepo): Promise<void> {
  await writeFile(join(repo.outside, "lease.json"), OUTSIDE_LEASE);
  await mkdir(join(repo.outside, "folder"));
  await writeFile(join(repo.outside, "folder", "kept.txt"), "kept\n");
}

/** Without the flag: `acquireLease` refuses before anything is created and nothing outside changes. */
async function expectPlatformRefusal(repo: LeaseRepo, hooks: Hooks): Promise<void> {
  const outsideBefore = await snapshot(repo.outside);
  const result = await acquireLease(repo.root, hooks);
  expect(codesOf(problemsOf(result))).toEqual([PLATFORM]);
  expect(problemsOf(result)[0]?.message).toBe(PLATFORM_MESSAGE);
  expect(await exists(join(repo.root, ".fx"))).toBe(false);
  expect(await snapshot(repo.outside)).toEqual(outsideBefore);
}

describe("acquireLease on a repository", () => {
  it("REQ-033/S-4/AC-3 one scheduler holds the lease; a second is refused until the first releases it (macOS), the platform refusal elsewhere", async () => {
    await withLeaseRepo(async (repo) => {
      const hooks: Hooks = { now: () => T, pid: () => process.pid };
      if (!DARWIN) {
        await expectPlatformRefusal(repo, hooks);
        return;
      }
      const first = await acquireLease(repo.root, hooks);
      expect(problemsOf(first)).toEqual([]);
      if (!first.ok) return;
      repo.leases.push(first.lease);
      const leasePath = join(repo.real, LEASE);
      expect(await modeOf(leasePath)).toBe(0o600);
      expect(await modeOf(join(repo.real, ".fx"))).toBe(0o700);
      expect(await modeOf(join(repo.real, ".fx/scheduler"))).toBe(0o700);
      await expectModifiedAt(leasePath, T);
      const written = JSON.parse(await readFile(leasePath, "utf8")) as Record<string, unknown>;
      expect(written["format"]).toBe(1);
      expect(written["token"]).toMatch(/^[0-9a-f]{32}$/);
      expect(written["token"]).toBe(first.lease.token);
      expect(written["pid"]).toBe(process.pid);
      expect(written["host"]).toBe(hostname());
      const startedAt = String(written["startedAt"]);
      expect(new Date(startedAt).toISOString()).toBe(startedAt);

      const second = await acquireLease(repo.root, hooks);
      expect(codesOf(problemsOf(second))).toEqual([HELD]);
      expect(problemsOf(second)[0]?.message).toBe(`a scheduler is running (pid ${String(process.pid)}, since ${startedAt})`);

      expect(await releaseLease(repo.root, first.lease, hooks)).toEqual([]);
      expect(await exists(leasePath)).toBe(false);
      const third = await mustAcquire(repo, hooks);
      expect(third.token).not.toBe(first.lease.token);
      expect(await tokenAt(repo.real)).toBe(third.token);
    });
  });

  it("REQ-033/S-4/AC-3 a root given through a symbolic link is accepted (macOS), the platform refusal elsewhere", async () => {
    await withLeaseRepo(async (repo) => {
      const linked = join(repo.outside, "repo-link");
      await symlink(repo.real, linked);
      const hooks: Hooks = { now: () => T, pid: () => process.pid };
      const result = await acquireLease(linked, hooks);
      if (!DARWIN) {
        expect(codesOf(problemsOf(result))).toEqual([PLATFORM]);
        expect(await exists(join(repo.real, ".fx"))).toBe(false);
        return;
      }
      expect(problemsOf(result)).toEqual([]);
      if (!result.ok) return;
      repo.leases.push(result.lease);
      expect(await tokenAt(repo.real)).toBe(result.lease.token);
    });
  });

  it("REQ-033/S-4/AC-3 without the flag acquireLease returns SCHEDULE_PLATFORM and creates nothing, on every platform", async () => {
    await withLeaseRepo(async (repo) => {
      await expectPlatformRefusal(repo, { now: () => T, pid: () => process.pid, flagSupported: notSupported });
    });
  });
});

/** On macOS: the swap is made, the lease refused as unsafe at `path`, nothing outside touched. Elsewhere: the platform refusal, no swap tried. */
async function expectSwapRefused(
  swap: (repo: LeaseRepo) => Promise<void>,
  path: string,
  words: readonly string[],
  extra: Partial<Hooks> = {},
): Promise<void> {
  await withLeaseRepo(async (repo) => {
    await fillOutside(repo);
    const hooks: Hooks = { now: () => T, pid: () => 4242, ...extra };
    if (!DARWIN) {
      await expectPlatformRefusal(repo, hooks);
      return;
    }
    await swap(repo);
    const outsideBefore = await snapshot(repo.outside);
    const result = await acquireLease(repo.root, hooks);
    const problems = problemsOf(result);
    expect(codesOf(problems)).toEqual([UNSAFE]);
    expect(problems[0]?.path).toBe(path);
    expect(problems[0]?.message).toContain(path);
    for (const word of words) expect(problems[0]?.message).toContain(word);
    expect(await snapshot(repo.outside)).toEqual(outsideBefore);
  });
}

describe("acquireLease on a swapped path", () => {
  it("REQ-033/S-4/AC-4 .fx as a link to an outside folder is refused", async () => {
    await expectSwapRefused(async (repo) => {
      await symlink(join(repo.outside, "folder"), join(repo.root, ".fx"));
    }, ".fx", ["link"]);
  });

  it("REQ-033/S-4/AC-4 .fx/scheduler as a link to an outside folder is refused", async () => {
    await expectSwapRefused(async (repo) => {
      await mkdir(join(repo.root, ".fx"), { mode: 0o700 });
      await symlink(join(repo.outside, "folder"), join(repo.root, ".fx/scheduler"));
    }, ".fx/scheduler", ["link"]);
  });

  it("REQ-033/S-4/AC-4 a writable .fx/scheduler is refused with the advice chmod go-w", async () => {
    await expectSwapRefused(async (repo) => {
      await makeSchedulerFolder(repo.root);
      await chmod(join(repo.root, ".fx/scheduler"), 0o777);
    }, ".fx/scheduler", ["chmod go-w"]);
  });

  it("REQ-033/S-4/AC-4 lease.json as a link to an outside file holding a valid lease is refused", async () => {
    await expectSwapRefused(async (repo) => {
      await makeSchedulerFolder(repo.root);
      await symlink(join(repo.outside, "lease.json"), join(repo.root, LEASE));
    }, LEASE, []);
  });

  it("REQ-033/S-4/AC-4 lease.json with a second hard link is refused and its text is kept", async () => {
    await withLeaseRepo(async (repo) => {
      const hooks: Hooks = { now: () => T, pid: () => 4343 };
      if (!DARWIN) {
        await expectPlatformRefusal(repo, hooks);
        return;
      }
      await makeSchedulerFolder(repo.root);
      await writeDated(repo.root, LEASE, OUTSIDE_LEASE, T - 200_000);
      await link(join(repo.root, LEASE), join(repo.outside, "second-name.json"));
      const outsideBefore = await snapshot(repo.outside);
      const result = await acquireLease(repo.root, hooks);
      const problems = problemsOf(result);
      expect(codesOf(problems)).toEqual([UNSAFE]);
      expect(problems[0]?.path).toBe(LEASE);
      expect(problems[0]?.message).toContain(LEASE);
      expect(await readFile(join(repo.root, LEASE), "utf8")).toBe(OUTSIDE_LEASE);
      expect(await snapshot(repo.outside)).toEqual(outsideBefore);
    });
  });

  it("REQ-033/S-4/AC-4 a folder owned by another user than the hook's uid is refused", async () => {
    const otherUid = (process.getuid?.() ?? 0) + 1;
    await expectSwapRefused(async (repo) => {
      await makeSchedulerFolder(repo.root);
    }, ".fx", [], { uid: () => otherUid });
  });
});

describe("renewLease and releaseLease", () => {
  it("REQ-033/S-4/AC-7 a renewal touches the lease; readLease sees it live, then stale once silent past the TTL", async () => {
    await withLeaseRepo(async (repo) => {
      const clock: Clock = { now: T };
      const hooks = hooksOf(clock, 4242);
      if (!DARWIN) {
        expect(codesOf(problemsOf(await acquireLease(repo.root, hooks)))).toEqual([PLATFORM]);
        return;
      }
      const lease = await mustAcquire(repo, hooks);
      clock.now = T + 30_000;
      expect(await renewLease(repo.root, lease, hooks)).toEqual([]);
      await expectModifiedAt(join(repo.real, LEASE), T + 30_000);
      clock.now = T + 60_000;
      expect((await readLease(repo.root, hooks)).kind).toBe("live");
      clock.now = T + 30_000 + 121_000;
      expect((await readLease(repo.root, hooks)).kind).toBe("stale");
    });
  });

  it("REQ-033/S-4/AC-7 a renewal after the lease file was removed is SCHEDULE_LOCK_LOST and creates nothing", async () => {
    await withLeaseRepo(async (repo) => {
      const clock: Clock = { now: T };
      const hooks = hooksOf(clock, 4242);
      if (!DARWIN) {
        expect(codesOf(problemsOf(await acquireLease(repo.root, hooks)))).toEqual([PLATFORM]);
        return;
      }
      const lease = await mustAcquire(repo, hooks);
      await unlink(join(repo.root, LEASE));
      clock.now = T + 30_000;
      expect(codesOf(await renewLease(repo.root, lease, hooks))).toEqual([LOST]);
      expect(await exists(join(repo.root, LEASE))).toBe(false);
    });
  });

  it("REQ-033/S-4/AC-7 the first owner neither renews nor releases another owner's lease", async () => {
    await withLeaseRepo(async (repo) => {
      const clock: Clock = { now: T };
      const hooks = hooksOf(clock, 4242);
      if (!DARWIN) {
        expect(codesOf(problemsOf(await acquireLease(repo.root, hooks)))).toEqual([PLATFORM]);
        return;
      }
      const first = await mustAcquire(repo, hooks);
      await unlink(join(repo.root, LEASE));
      clock.now = T + 1_000;
      const other = await mustAcquire(repo, hooksOf(clock, 5555));
      const before = await snapshot(join(repo.real, ".fx"));
      clock.now = T + 30_000;
      const renewed = await renewLease(repo.root, first, hooks);
      expect(codesOf(renewed)).toEqual([LOST]);
      expect(renewed[0]?.message).toBe("the scheduler's lease was replaced or removed; it stops");
      expect(await releaseLease(repo.root, first, hooks)).toEqual([]);
      expect(await tokenAt(repo.real)).toBe(other.token);
      expect(await snapshot(join(repo.real, ".fx"))).toEqual(before);
    });
  });

  it("REQ-033/S-4/AC-7 a release removes the own lease once, a second does nothing, a renewal after it is SCHEDULE_LOCK_LOST", async () => {
    await withLeaseRepo(async (repo) => {
      const clock: Clock = { now: T };
      const hooks = hooksOf(clock, 4242);
      if (!DARWIN) {
        expect(codesOf(problemsOf(await acquireLease(repo.root, hooks)))).toEqual([PLATFORM]);
        return;
      }
      const lease = await mustAcquire(repo, hooks);
      expect(await releaseLease(repo.root, lease, hooks)).toEqual([]);
      expect(await exists(join(repo.root, LEASE))).toBe(false);
      expect(await releaseLease(repo.root, lease, hooks)).toEqual([]);
      expect(await exists(join(repo.root, LEASE))).toBe(false);
      clock.now = T + 30_000;
      expect(codesOf(await renewLease(repo.root, lease, hooks))).toEqual([LOST]);
      expect(await exists(join(repo.root, LEASE))).toBe(false);
    });
  });
});

describe("readLease and the stop marker", () => {
  it("REQ-033/S-4/AC-8 readLease judges the lease without writing anything", async () => {
    await withLeaseRepo(async (repo) => {
      const clock: Clock = { now: T };
      const hooks = hooksOf(clock, 4343);
      expect(await readLease(repo.root, hooks)).toEqual({ kind: "none" });

      await makeSchedulerFolder(repo.root);
      const startedAt = new Date(T - 5_000).toISOString();
      const token = "0123456789abcdef0123456789abcdef";
      await writeDated(repo.root, LEASE, leaseText({ token, pid: 4242, host: "h1", startedAt }), T - 1_000);
      await writeFile(join(repo.outside, "lease.json"), OUTSIDE_LEASE);

      const cases: readonly { readonly prepare: () => Promise<void>; readonly mac: (view: Awaited<ReturnType<typeof readLease>>) => void }[] = [
        {
          prepare: () => Promise.resolve(),
          mac: (view) => {
            expect(view).toEqual({ kind: "live", token, pid: 4242, startedAt });
          },
        },
        {
          prepare: async () => {
            const at = (T - 121_000) / 1000;
            await utimes(join(repo.root, LEASE), at, at);
          },
          mac: (view) => {
            expect(view).toEqual({ kind: "stale" });
          },
        },
        {
          prepare: () => writeDated(repo.root, LEASE, "", T - 1_000),
          mac: (view) => {
            expect(view.kind).toBe("unsafe");
            if (view.kind === "unsafe") expect(codesOf(view.problems)).toEqual([HELD]);
          },
        },
        {
          prepare: async () => {
            await unlink(join(repo.root, LEASE));
            await symlink(join(repo.outside, "lease.json"), join(repo.root, LEASE));
          },
          mac: (view) => {
            expect(view.kind).toBe("unsafe");
            if (view.kind === "unsafe") {
              expect(codesOf(view.problems)).toEqual([UNSAFE]);
              expect(view.problems[0]?.path).toBe(LEASE);
            }
          },
        },
      ];
      for (const one of cases) {
        await one.prepare();
        const before = await snapshot(repo.real);
        const outsideBefore = await snapshot(repo.outside);
        const view = await readLease(repo.root, hooks);
        if (DARWIN) {
          one.mac(view);
        } else {
          expect(view.kind).toBe("unsafe");
          if (view.kind === "unsafe") {
            expect(codesOf(view.problems)).toEqual([UNSAFE]);
            expect(view.problems[0]?.message).toContain("cannot be read safely on this platform");
          }
        }
        expect(await snapshot(repo.real)).toEqual(before);
        expect(await snapshot(repo.outside)).toEqual(outsideBefore);
      }
    });
  });

  it("REQ-033/S-4/AC-8 requestStop creates the marker in a private folder, twice; clearStop removes it, twice (macOS); the platform refusal elsewhere", async () => {
    await withLeaseRepo(async (repo) => {
      const hooks = hooksOf({ now: T }, 4242);
      expect(await stopRequested(repo.root)).toBe(false);
      if (!DARWIN) {
        expect(codesOf(await requestStop(repo.root, hooks))).toEqual([PLATFORM]);
        expect(await exists(join(repo.root, ".fx"))).toBe(false);
        expect(await stopRequested(repo.root)).toBe(false);
        return;
      }
      expect(await requestStop(repo.root, hooks)).toEqual([]);
      expect(await modeOf(join(repo.real, ".fx"))).toBe(0o700);
      expect(await modeOf(join(repo.real, ".fx/scheduler"))).toBe(0o700);
      expect(await modeOf(join(repo.real, STOP))).toBe(0o600);
      expect(await requestStop(repo.root, hooks)).toEqual([]);
      expect(await stopRequested(repo.root)).toBe(true);
      expect(await clearStop(repo.root)).toEqual([]);
      expect(await stopRequested(repo.root)).toBe(false);
      expect(await exists(join(repo.real, STOP))).toBe(false);
      expect(await clearStop(repo.root)).toEqual([]);
    });
  });

  it("REQ-033/S-4/AC-8 acquireLease removes a stop marker left by an earlier run (macOS); the platform refusal elsewhere", async () => {
    await withLeaseRepo(async (repo) => {
      const hooks = hooksOf({ now: T }, 4242);
      if (!DARWIN) {
        expect(codesOf(problemsOf(await acquireLease(repo.root, hooks)))).toEqual([PLATFORM]);
        return;
      }
      expect(await requestStop(repo.root, hooks)).toEqual([]);
      expect(await stopRequested(repo.root)).toBe(true);
      await mustAcquire(repo, hooks);
      expect(await stopRequested(repo.root)).toBe(false);
      expect(await exists(join(repo.real, STOP))).toBe(false);
    });
  });

  it("REQ-033/S-4/AC-8 a link at the marker's path counts as a stop, is never written through, and clearStop removes the link only", async () => {
    await withLeaseRepo(async (repo) => {
      const hooks = hooksOf({ now: T }, 4242);
      const target = join(repo.outside, "target.txt");
      await writeFile(target, "outside\n");
      await makeSchedulerFolder(repo.root);
      await symlink(target, join(repo.root, STOP));
      const outsideBefore = await snapshot(repo.outside);
      expect(await stopRequested(repo.root)).toBe(true);
      const asked = await requestStop(repo.root, hooks);
      expect(codesOf(asked)).toEqual(DARWIN ? [] : [PLATFORM]);
      expect(await snapshot(repo.outside)).toEqual(outsideBefore);
      expect(await clearStop(repo.root)).toEqual([]);
      expect(await exists(join(repo.root, STOP))).toBe(false);
      expect(await readFile(target, "utf8")).toBe("outside\n");
      expect(await snapshot(repo.outside)).toEqual(outsideBefore);
    });
  });
});

describe("review findings", () => {
  it("REQ-033/S-4/AC-7 a released lease, released again or renewed, never touches another lease whose descriptor reused its number", async () => {
    await withLeaseRepo(async (a) => {
      await withLeaseRepo(async (b) => {
        const clock: Clock = { now: T };
        const hooks = hooksOf(clock, 4242);
        if (!DARWIN) {
          expect(codesOf(problemsOf(await acquireLease(a.root, hooks)))).toEqual([PLATFORM]);
          return;
        }
        const first = await mustAcquire(a, hooks);
        expect(await releaseLease(a.root, first, hooks)).toEqual([]);
        const second = await mustAcquire(b, hooksOf(clock, 5555));
        const leaseOfB = join(b.real, LEASE);
        clock.now = T + 30_000;
        expect(codesOf(await renewLease(a.root, first, hooks))).toEqual([LOST]);
        await expectModifiedAt(leaseOfB, T);
        expect(await releaseLease(a.root, first, hooks)).toEqual([]);
        expect(await renewLease(b.root, second, hooksOf(clock, 5555))).toEqual([]);
        expect(await tokenAt(b.real)).toBe(second.token);
      });
    });
  });

  it("REQ-033/S-4/AC-7 a renewal through a .fx/scheduler swapped for a link to an outside folder is SCHEDULE_LOCK_LOST", async () => {
    await withLeaseRepo(async (repo) => {
      const clock: Clock = { now: T };
      const hooks = hooksOf(clock, 4242);
      if (!DARWIN) {
        expect(codesOf(problemsOf(await acquireLease(repo.root, hooks)))).toEqual([PLATFORM]);
        return;
      }
      const lease = await mustAcquire(repo, hooks);
      await rename(join(repo.real, ".fx/scheduler"), join(repo.outside, "scheduler"));
      await symlink(join(repo.outside, "scheduler"), join(repo.real, ".fx/scheduler"), "dir");
      clock.now = T + 30_000;
      expect(codesOf(await renewLease(repo.root, lease, hooks))).toEqual([LOST]);
    });
  });

  it("REQ-033/S-4/AC-8 stopRequested is true when .fx/scheduler is a regular file (an lstat error other than missing)", async () => {
    await withLeaseRepo(async (repo) => {
      await mkdir(join(repo.root, ".fx"), { mode: 0o700 });
      await writeFile(join(repo.root, ".fx/scheduler"), "not a folder", { mode: 0o600 });
      expect(await stopRequested(repo.root)).toBe(true);
    });
  });
});
