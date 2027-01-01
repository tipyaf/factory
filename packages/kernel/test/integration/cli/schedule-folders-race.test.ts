// needs-macos (not on CI): listed since it was written; it checks the folders of both systems
import { mkdirSync, rmdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, guardCommand } from "../../../src/loop/schedule-guard.ts";
import { acquireLease, type LeaseView } from "../../../src/loop/schedule-lock.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { COMMANDS, registered } from "../../support/schedule-guard.ts";
import { codesOf, DARWIN, exists, LEASE, modeOf, mustAcquire, PLATFORM, problemsOf, snapshot, UNSAFE, withLeaseRepo, type LeaseRepo } from "../../support/schedule-lease.ts";

/**
 * Two `fx` commands at the same moment: one ends and removes the empty folders it created (`cleanup`), the other one is
 * preparing them. Nothing sleeps: what the ending command does happens right before or right after one chosen system call.
 */

type Call = "lstat" | "mkdir" | "rmdirSync";
type Watch = (call: Call, path: string) => void;

const disk = vi.hoisted(() => {
  const none = (): void => undefined;
  const watch: { before: Watch; after: Watch; none: Watch } = { before: none, after: none, none };
  return watch;
});

// schedule-guard.ts uses the promises, schedule-lock.ts the callbacks.
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const watched = (call: Exclude<Call, "rmdirSync">) => async (path: string, ...rest: unknown[]) => {
    disk.before(call, path);
    try {
      return await (real[call] as (...args: unknown[]) => Promise<unknown>)(path, ...rest);
    } finally {
      disk.after(call, path);
    }
  };
  return { ...real, lstat: watched("lstat"), mkdir: watched("mkdir") };
});

vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const watched = (call: Exclude<Call, "rmdirSync">) => (path: string, ...rest: unknown[]) => {
    const done = rest.pop() as (...answer: unknown[]) => void;
    disk.before(call, path);
    (real[call] as (...args: unknown[]) => void)(path, ...rest, (...answer: unknown[]) => {
      disk.after(call, path);
      done(...answer);
    });
  };
  const removing = (path: string, ...rest: unknown[]): void => {
    disk.before("rmdirSync", path);
    (real.rmdirSync as (...args: unknown[]) => void)(path, ...rest);
  };
  return { ...real, lstat: watched("lstat"), mkdir: watched("mkdir"), rmdirSync: removing };
});

const FX = ".fx";
const SCHEDULER = ".fx/scheduler";
/** The folders each side prepares, in this order. */
const GUARD_FOLDERS = [FX, SCHEDULER, COMMANDS];
const LEASE_FOLDERS = [FX, SCHEDULER];
const OWN_FILE = `${String(process.pid)}.json`;

function makeFolders(root: string, folders: readonly string[]): void {
  for (const rel of folders) mkdirSync(join(root, rel), { mode: 0o700 });
}

/** What `cleanup` of the other command does: each folder, deepest first, only when it is empty. */
function removeFolders(root: string, folders: readonly string[]): void {
  for (const rel of [...folders].reverse()) {
    try {
      rmdirSync(join(root, rel));
    } catch {
      // not empty, or already gone
    }
  }
}

/** Calls `act` with the number of the call, each time `call` is made on `path`. */
function each(call: Call, path: string, act: (nth: number) => void): Watch {
  let nth = 0;
  return (made, at) => {
    if (made === call && at === path) act((nth += 1));
  };
}

function once(call: Call, path: string, act: () => void): Watch {
  return each(call, path, (nth) => {
    if (nth === 1) act();
  });
}

function guard(root: string): Promise<Problem[]> {
  return guardCommand(root, "story", ["start", "REQ-010/S-1"], {}, (): Promise<LeaseView> => Promise.resolve({ kind: "none" }));
}

/** Runs `fn` with a fresh repository on macOS. Elsewhere nothing prepares the folders: the guard registers nothing, the lease is refused. */
async function onMac(fn: (repo: LeaseRepo) => Promise<void>): Promise<void> {
  await withLeaseRepo(async (repo) => {
    if (DARWIN) {
      await fn(repo);
      return;
    }
    expect(await guard(repo.real)).toEqual([]);
    expect(codesOf(problemsOf(await acquireLease(repo.real)))).toEqual([PLATFORM]);
    expect(await exists(join(repo.real, FX))).toBe(false);
  });
}

async function expectRegistered({ real }: LeaseRepo): Promise<void> {
  expect(await guard(real)).toEqual([]);
  expect((await registered(real))?.map((file) => file.name)).toEqual([OWN_FILE]);
  for (const rel of GUARD_FOLDERS) expect(await modeOf(join(real, rel)), rel).toBe(0o700);
}

async function expectLease(repo: LeaseRepo): Promise<void> {
  const lease = await mustAcquire(repo);
  expect(lease.path).toBe(join(repo.real, LEASE));
  expect(await exists(lease.path)).toBe(true);
  for (const rel of LEASE_FOLDERS) expect(await modeOf(join(repo.real, rel)), rel).toBe(0o700);
}

interface Moment {
  readonly name: string;
  readonly arrange: (root: string) => void;
}

/** Every moment at which the folders can go away under the side that prepares `folders`. */
function moments(folders: readonly string[]): Moment[] {
  const found = folders.map((rel) => ({
    name: `right after ${rel} was found`,
    arrange: (root: string) => {
      makeFolders(root, folders);
      disk.after = once("lstat", join(root, rel), () => {
        removeFolders(root, folders);
      });
    },
  }));
  return [
    ...found,
    {
      name: "right after another command created .fx first",
      arrange: (root) => {
        disk.before = once("mkdir", join(root, FX), () => {
          makeFolders(root, folders);
        });
        disk.after = once("mkdir", join(root, FX), () => {
          removeFolders(root, folders);
        });
      },
    },
    {
      // The command that ends removes its folders one by one, so it alone can make as many tries fail as it has folders.
      name: "one by one, each during another try",
      arrange: (root) => {
        makeFolders(root, folders);
        const left = [...folders];
        disk.after = (call, path) => {
          const deepest = left.at(-1);
          if (deepest === undefined || call !== "lstat" || path !== join(root, deepest)) return;
          left.pop();
          removeFolders(root, [deepest]);
        };
      },
    },
  ];
}

afterEach(() => {
  disk.before = disk.none;
  disk.after = disk.none;
  cleanup();
});

describe("a command that ends removes the folders another one is preparing", () => {
  for (const { name, arrange } of moments(GUARD_FOLDERS)) {
    it(`REQ-033/S-6/AC-8 a guarded command still registers when the folders are removed ${name}`, async () => {
      await onMac(async (repo) => {
        arrange(repo.real);
        await expectRegistered(repo);
      });
    });
  }

  for (const { name, arrange } of moments(LEASE_FOLDERS)) {
    it(`REQ-033/S-4/AC-3 a scheduler still takes the lease when the folders are removed ${name}`, async () => {
      await onMac(async (repo) => {
        arrange(repo.real);
        await expectLease(repo);
      });
    });
  }

  it("REQ-033/S-6/AC-8 a guarded command is refused after five tries when the folders are removed every time", async () => {
    await onMac(async ({ real }) => {
      let tries = 0;
      disk.after = each("lstat", join(real, COMMANDS), (nth) => {
        tries = nth;
        removeFolders(real, GUARD_FOLDERS);
      });
      await expect(guard(real)).rejects.toMatchObject({ code: "ENOENT" });
      expect(tries).toBe(5);
      expect(await exists(join(real, FX))).toBe(false);
    });
  });

  it("REQ-033/S-4/AC-3 a scheduler is refused after five tries when the folders are removed every time", async () => {
    await onMac(async ({ real }) => {
      let tries = 0;
      disk.after = each("lstat", join(real, SCHEDULER), (nth) => {
        tries = nth;
        removeFolders(real, LEASE_FOLDERS);
      });
      const problems = problemsOf(await acquireLease(real));
      expect(codesOf(problems)).toEqual([UNSAFE]);
      expect(problems[0]?.message).toContain("ENOENT");
      expect(tries).toBe(5);
      expect(await exists(join(real, FX))).toBe(false);
    });
  });

  it("REQ-033/S-6/AC-8 a link put in place of a folder between two tries is refused, by a guarded command and by a scheduler", async () => {
    for (const refused of [
      async (root: string) => expect(guard(root)).rejects.toThrow(/\.fx\/scheduler is not safe .*\(link\)/),
      async (root: string) => {
        const problems = problemsOf(await acquireLease(root));
        expect(codesOf(problems)).toEqual([UNSAFE]);
        expect(problems[0]?.message).toContain(".fx/scheduler is a link");
      },
    ]) {
      await onMac(async ({ real, outside }) => {
        makeFolders(real, GUARD_FOLDERS);
        const before = await snapshot(outside);
        // The first try finds `.fx/scheduler` and loses it; the link is there when the second one starts.
        disk.after = once("lstat", join(real, SCHEDULER), () => {
          removeFolders(real, GUARD_FOLDERS);
        });
        let starts = 0;
        disk.before = each("lstat", join(real, FX), (nth) => {
          starts = nth;
          if (nth !== 2) return;
          mkdirSync(join(real, FX), { mode: 0o700 });
          symlinkSync(outside, join(real, SCHEDULER));
        });
        await refused(real);
        // A refusal is final: only a folder that went away starts another try.
        expect(starts).toBe(2);
        expect(await snapshot(outside)).toEqual(before);
      });
    }
  });

  it("REQ-033/S-6/AC-8 a command that made a folder twice removes each of its folders once, deepest first", async () => {
    await onMac(async ({ real }) => {
      disk.after = once("lstat", join(real, SCHEDULER), () => {
        removeFolders(real, GUARD_FOLDERS);
      });
      await expectRegistered({ real } as LeaseRepo);
      const removed: string[] = [];
      disk.before = (call, path) => {
        if (call === "rmdirSync") removed.push(path);
      };
      cleanup();
      expect(removed).toEqual([...GUARD_FOLDERS].reverse().map((rel) => join(real, rel)));
      expect(await exists(join(real, FX))).toBe(false);
    });
  });
});
