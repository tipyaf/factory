import { spawnSync } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, open, rm, symlink, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Command } from "../../../src/cli/registry.ts";
import { runCli } from "../../../src/cli/run.ts";
import { releaseLease, type LeaseView } from "../../../src/loop/schedule-lock.ts";
import { listCommands, type CommandsRead } from "../../../src/loop/schedule-children.ts";
import { guardCommand, release } from "../../../src/loop/schedule-guard.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { DARWIN, exists, makeSchedulerFolder, mustAcquire, snapshot, withLeaseRepo } from "../../support/schedule-lease.ts";
import { captureIo, COMMANDS, leaseByHand, liveLease, registered, registryOf, TOKEN_ENV, type Registered } from "../../support/schedule-guard.ts";
import { withStoryRepo } from "../../support/story-repo.ts";

const OWN_FILE = `${String(process.pid)}.json`;
const START_ARGS = ["start", "REQ-010/S-1"];

function noProblems(): Problem[] {
  return [];
}

function codes(problems: readonly { readonly code: string }[]): string[] {
  return problems.map((problem) => problem.code);
}

/** A command that records that it ran, and what `observe` saw while it ran. */
function command<T>(name: string, observe: () => T | Promise<T>): { command: Command; seen: T[] } {
  const seen: T[] = [];
  return {
    seen,
    command: {
      name,
      summary: `${name} command`,
      run: async () => {
        seen.push(await observe());
        return 0;
      },
    },
  };
}

/** Runs one command line through `runCli` with the real guard bound to `root` and `process.env`, and the module's release. */
async function runGuarded(root: string, cmd: Command, args: readonly string[] = []): Promise<{ code: number; err: string }> {
  const io = captureIo();
  const code = await runCli([cmd.name, ...args], {
    registry: registryOf(cmd),
    io,
    version: "0.0.0",
    checkToolchain: noProblems,
    guard: (name: string, rest: readonly string[]) => guardCommand(root, name, rest, process.env),
    release,
  });
  return { code, err: io.err.join("") };
}

type HandleWrite = (this: FileHandle, ...args: unknown[]) => Promise<unknown>;

/**
 * Makes every `write` and `writeFile` of a file handle call `observe` first (once at a time), as a scheduler that lists
 * `.fx/scheduler/commands` at that moment; returns the function that restores them.
 */
async function listWhileWriting(observe: () => Promise<void>): Promise<() => void> {
  const dir = await mkdtemp(join(tmpdir(), "fx-handle-"));
  const handle = await open(join(dir, "probe"), "w");
  const proto = Object.getPrototypeOf(handle) as Record<"write" | "writeFile", HandleWrite>;
  await handle.close();
  await rm(dir, { recursive: true, force: true });
  const originals = { write: proto.write, writeFile: proto.writeFile };
  let busy = false;
  for (const key of ["write", "writeFile"] as const) {
    const original = originals[key];
    proto[key] = async function (this: FileHandle, ...args: unknown[]): Promise<unknown> {
      if (!busy) {
        busy = true;
        try {
          await observe();
        } finally {
          busy = false;
        }
      }
      return original.apply(this, args);
    };
  }
  return () => {
    proto.write = originals.write;
    proto.writeFile = originals.writeFile;
  };
}

function isIso(value: unknown): boolean {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

afterEach(() => {
  delete process.env["FACTORY_SCHEDULED_BY"];
});

describe("the token is read once", () => {
  it("REQ-033/S-6/AC-3 a guarded command passes once with the token, and nothing it spawns gets the variable", async () => {
    await withLeaseRepo(async (repo) => {
      const token = DARWIN ? (await mustAcquire(repo)).token : "fedcba9876543210fedcba9876543210";
      if (!DARWIN) await leaseByHand(repo.root, process.pid, token);
      const probe = command("probe", () => {
        const child = spawnSync(process.execPath, ["-e", `process.stdout.write(process.env.${TOKEN_ENV} ?? "")`], { env: process.env, encoding: "utf8" });
        return child.stdout;
      });

      process.env[TOKEN_ENV] = token;
      const result = await runGuarded(repo.root, probe.command);
      expect(process.env[TOKEN_ENV]).toBeUndefined();
      if (DARWIN) {
        expect(result.code, result.err).toBe(0);
        expect(probe.seen).toEqual([""]);
      } else {
        expect(result.code, result.err).toBe(1);
        expect(result.err).toContain("SCHEDULE_LOCK_UNSAFE");
        expect(probe.seen).toEqual([]);
      }
    });
  });

  it("REQ-033/S-6/AC-3 an unguarded command loses the variable too, and runs on every platform", async () => {
    await withLeaseRepo(async (repo) => {
      const token = DARWIN ? (await mustAcquire(repo)).token : "fedcba9876543210fedcba9876543210";
      if (!DARWIN) await leaseByHand(repo.root, process.pid, token);
      const check = command("check", () => true);

      process.env[TOKEN_ENV] = token;
      const result = await runGuarded(repo.root, check.command);
      expect(result.code, result.err).toBe(0);
      expect(check.seen).toEqual([true]);
      expect(process.env[TOKEN_ENV]).toBeUndefined();
    });
  });

  it("REQ-033/S-6/AC-3 a guard that throws is an internal error and the command does not run", async () => {
    await withLeaseRepo(async (repo) => {
      const probe = command("probe", () => true);
      process.env[TOKEN_ENV] = "fedcba9876543210fedcba9876543210";
      const io = captureIo();
      const code = await runCli(["probe"], {
        registry: registryOf(probe.command),
        io,
        version: "0.0.0",
        checkToolchain: noProblems,
        guard: () => Promise.reject(new Error(`the lease of ${repo.root} cannot be read`)),
      });
      expect(code).toBe(2);
      expect(io.err.join("")).toContain(`the lease of ${repo.root} cannot be read`);
      expect(probe.seen).toEqual([]);
    });
  });
});

describe("a guarded command registers itself", () => {
  it("REQ-033/S-6/AC-8 a guarded command has its own file while it runs, removed after, also when it threw", async () => {
    await withStoryRepo(async ({ root }) => {
      delete process.env["FACTORY_SCHEDULED_BY"];
      const probe = command("probe", () => registered(root));
      const result = await runGuarded(root, probe.command);
      expect(result.code, result.err).toBe(0);
      expect(probe.seen).toHaveLength(1);

      if (!DARWIN) {
        expect(probe.seen).toEqual([undefined]);
        expect(await exists(join(root, COMMANDS))).toBe(false);
        return;
      }
      const during: Registered[] = probe.seen[0] ?? [];
      expect(during.map((file) => file.name)).toEqual([OWN_FILE]);
      expect(during[0]?.mode).toBe(0o600);
      expect(during[0]?.entry["pid"]).toBe(process.pid);
      expect(during[0]?.entry["command"]).toBe("probe");
      expect(during[0]?.entry["scheduled"]).toBe(false);
      expect(isIso(during[0]?.entry["startedAt"])).toBe(true);
      expect(await registered(root)).toEqual([]);

      let ranThrowing = false;
      const throwing: Command = {
        name: "probe",
        summary: "probe command",
        run: () => {
          ranThrowing = true;
          throw new Error("probe broke");
        },
      };
      const thrown = await runGuarded(root, throwing);
      expect(thrown.code).toBe(2);
      expect(ranThrowing).toBe(true);
      expect(await registered(root)).toEqual([]);
    });
  });

  it("REQ-033/S-6/AC-8 an unguarded command does not register", async () => {
    await withStoryRepo(async ({ root }) => {
      const check = command("check", () => registered(root));
      const result = await runGuarded(root, check.command);
      expect(result.code, result.err).toBe(0);
      expect(check.seen).toHaveLength(1);
      expect(check.seen[0] ?? []).toEqual([]);
    });
  });

  it("REQ-033/S-6/AC-8 a command the scheduler started registers as scheduled", async () => {
    await withStoryRepo(async ({ root }) => {
      const probe = command("probe", () => registered(root));
      if (!DARWIN) {
        const result = await runGuarded(root, probe.command);
        expect(result.code, result.err).toBe(0);
        expect(probe.seen).toEqual([undefined]);
        return;
      }
      const lease = await liveLease(root);
      process.env[TOKEN_ENV] = lease.token;
      try {
        const result = await runGuarded(root, probe.command);
        expect(result.code, result.err).toBe(0);
        const during: Registered[] = probe.seen[0] ?? [];
        expect(during.map((file) => file.name)).toEqual([OWN_FILE]);
        expect(during[0]?.entry["scheduled"]).toBe(true);
        expect(await registered(root)).toEqual([]);
      } finally {
        await releaseLease(root, lease);
      }
    });
  });

  it("REQ-033/S-6/AC-8 a commands folder that is a link makes the guard fail: the command does not run and nothing is written outside", async () => {
    await withStoryRepo(async ({ root }) => {
      const outside = await mkdtemp(join(tmpdir(), "fx-outside-"));
      try {
        const probe = command("probe", () => true);
        if (!DARWIN) {
          const result = await runGuarded(root, probe.command);
          expect(result.code, result.err).toBe(0);
          expect(probe.seen).toEqual([true]);
          expect(await snapshot(outside)).toEqual({ "": "dir 700" });
          return;
        }
        await makeSchedulerFolder(root);
        await symlink(outside, join(root, COMMANDS));
        const before = await snapshot(outside);
        const result = await runGuarded(root, probe.command);
        expect(result.code, result.err).toBe(2);
        expect(probe.seen).toEqual([]);
        expect(await snapshot(outside)).toEqual(before);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });
});

describe("the guard registers before it reads the lease", () => {
  it("REQ-033/S-6/AC-9 the lease reader finds the command's file, and a refusal removes it", async () => {
    await withStoryRepo(async ({ root }) => {
      const env: NodeJS.ProcessEnv = { [TOKEN_ENV]: "a-token-of-the-environment" };
      let seen: Registered[] | undefined;
      const live: LeaseView = { kind: "live", token: "the-lease-token", pid: 4242, startedAt: "2026-12-19T10:00:00.000Z" };
      const reader = async (): Promise<LeaseView> => {
        seen = await registered(root);
        return live;
      };
      const problems = await guardCommand(root, "story", START_ARGS, env, reader);

      if (!DARWIN) {
        expect(problems).toEqual([]);
        expect(await exists(join(root, COMMANDS))).toBe(false);
        return;
      }
      expect(seen?.map((file) => file.name)).toEqual([OWN_FILE]);
      expect(seen?.[0]?.entry["scheduled"]).toBe(true);
      expect(codes(problems)).toEqual(["SCHEDULER_RUNNING"]);
      expect(await registered(root)).toEqual([]);
    });
  });

  it("REQ-033/S-6/AC-9 with no lease the file is there when the lease is read, and stays until release", async () => {
    await withStoryRepo(async ({ root }) => {
      const env: NodeJS.ProcessEnv = { [TOKEN_ENV]: "a-token-of-the-environment" };
      let seen: Registered[] | undefined;
      const reader = async (): Promise<LeaseView> => {
        seen = await registered(root);
        return { kind: "none" };
      };
      try {
        const problems = await guardCommand(root, "story", START_ARGS, env, reader);
        expect(problems).toEqual([]);

        if (!DARWIN) {
          expect(await exists(join(root, COMMANDS))).toBe(false);
          return;
        }
        expect(seen?.map((file) => file.name)).toEqual([OWN_FILE]);
        expect((await registered(root))?.map((file) => file.name)).toEqual([OWN_FILE]);
      } finally {
        release();
      }
      expect(await registered(root)).toEqual([]);
    });
  });

  it("REQ-033/S-6/AC-9 a scheduler listing the folder while the file is being written sees a person's command, never a problem", async () => {
    await withStoryRepo(async ({ root }) => {
      const env: NodeJS.ProcessEnv = {};
      const uid = process.getuid?.() ?? 0;
      const listings: CommandsRead[] = [];
      let atRead: CommandsRead | undefined;
      const reader = async (): Promise<LeaseView> => {
        atRead = await listCommands(root, uid, () => true);
        return { kind: "none" };
      };
      const restore = await listWhileWriting(async () => {
        listings.push(await listCommands(root, uid, () => true));
      });
      let problems: Problem[];
      try {
        problems = await guardCommand(root, "story", START_ARGS, env, reader);
      } finally {
        restore();
        release();
      }
      expect(problems).toEqual([]);

      if (!DARWIN) {
        expect(await exists(join(root, COMMANDS))).toBe(false);
        return;
      }
      for (const listing of listings) expect(listing.problems).toEqual([]);
      expect(atRead?.problems).toEqual([]);
      expect(atRead?.persons.map((person) => person.pid)).toEqual([process.pid]);
    });
  });
});

describe("the registration file's own protection", () => {
  it("REQ-033/S-6/AC-8 a group-writable .fx lets a guarded command run, and a <pid>.json planted as a link is removed, not followed", async () => {
    await withStoryRepo(async ({ root }) => {
      const outside = await mkdtemp(join(tmpdir(), "fx-outside-"));
      try {
        await writeFile(join(outside, "target"), "outside\n", { mode: 0o600 });
        await mkdir(join(root, ".fx"), { recursive: true });
        await chmod(join(root, ".fx"), 0o775);
        const probe = command("probe", () => registered(root));

        const first = await runGuarded(root, probe.command);
        expect(first.code, first.err).toBe(0);
        if (!DARWIN) {
          expect(probe.seen).toEqual([undefined]);
          expect(await exists(join(root, COMMANDS))).toBe(false);
          return;
        }
        expect((probe.seen[0] ?? []).map((file) => file.name)).toEqual([OWN_FILE]);
        expect(await registered(root)).toEqual([]);

        const before = await snapshot(outside);
        await symlink(join(outside, "target"), join(root, COMMANDS, `${String(process.pid)}.json`));
        const linked = command("probe", async () => (await lstat(join(root, COMMANDS, OWN_FILE))).isSymbolicLink());
        const second = await runGuarded(root, linked.command);
        expect(second.code, second.err).toBe(0);
        expect(linked.seen).toEqual([false]);
        expect(await snapshot(outside)).toEqual(before);
        expect(await exists(join(root, COMMANDS, OWN_FILE))).toBe(false);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });
});
