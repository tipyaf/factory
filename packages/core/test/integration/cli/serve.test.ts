import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { Server } from "node:net";
import { join } from "node:path";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serve } from "../../../src/api/serve.ts";
import { takeLock } from "../../../src/db/database.ts";
import { fakeClock } from "../../support/fake-clock.ts";
import { core, makeHome } from "../../support/import-home.ts";
import { NOW } from "../../support/read-api.ts";

interface ServeDocument {
  readonly socket: string | null;
  readonly problems: readonly Problem[];
}

const TEXT = "a file of someone else\n";

const homes: string[] = [];
const releases: (() => void)[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

/** A data folder made by `core migrate`; a short name keeps its socket path short. */
async function migrated(home: string, name: string): Promise<string> {
  const folder = join(home, name);
  const run = await core(home, ["migrate", "--data", folder]);
  if (run.status !== 0) throw new Error(`core migrate failed: ${run.stdout}${run.stderr}`);
  return folder;
}

function hold(folder: string): void {
  const lock = takeLock(folder);
  if (!lock.ok) throw new Error(`the lock was refused: ${JSON.stringify(lock.problems)}`);
  releases.push(() => {
    lock.release();
  });
}

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

/** Runs `core --json serve`, which must be refused; gives the codes of its problems. */
async function refusedStart(home: string, folder: string): Promise<string[]> {
  const run = await core(home, ["--json", "serve", "--data", folder]);
  expect(run.status, run.stdout + run.stderr).toBe(1);
  const document = JSON.parse(run.stdout) as ServeDocument;
  expect(document.socket).toBeNull();
  return codesOf(document.problems);
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const release of releases.splice(0)) release();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-060/S-5 core serve", () => {
  it("REQ-060/S-5/AC-4 a socket path taken by a file or a link is refused and left as it is", async () => {
    const home = newHome();
    const [withFile, withLink] = [await migrated(home, "a"), await migrated(home, "b")];
    const [file, link, target] = [join(withFile, "api.sock"), join(withLink, "api.sock"), join(home, "target")];
    writeFileSync(file, TEXT, { mode: 0o600 });
    symlinkSync(target, link);
    const before = lstatSync(file);

    expect(await refusedStart(home, withFile)).toEqual(["SOCKET_PATH_OCCUPIED"]);
    expect(await refusedStart(home, withLink)).toEqual(["SOCKET_PATH_OCCUPIED"]);

    const after = lstatSync(file);
    expect([readFileSync(file, "utf8"), after.ino, after.mode]).toEqual([TEXT, before.ino, before.mode]);
    expect(readlinkSync(link)).toBe(target);
    expect(lstatSync(target, { throwIfNoEntry: false })).toBeUndefined();
  });

  it("REQ-060/S-5/AC-4 a held lock, a path over 103 bytes and a missing database are refused", async () => {
    const home = newHome();
    const held = await migrated(home, "a");
    hold(held);
    expect(await refusedStart(home, held)).toEqual(["SERVER_RUNNING"]);
    expect(readdirSync(held)).not.toContain("api.sock");

    const room = 104 - Buffer.byteLength(join(home, "x", "api.sock"));
    const long = await migrated(home, "x".repeat(Math.max(room, 0) + 1));
    expect(Buffer.byteLength(join(long, "api.sock"))).toBeGreaterThan(103);
    expect(await refusedStart(home, long)).toEqual(["SOCKET_PATH_LONG"]);
    expect(readdirSync(long)).not.toContain("serve.lock");

    const empty = join(home, "c");
    mkdirSync(empty, { mode: 0o700 });
    expect(await refusedStart(home, empty)).toEqual(["DATABASE_MISSING"]);
    expect(readdirSync(empty)).toEqual([]);
  });

  it("REQ-060/S-5/AC-4 a start refused in this process frees the lock it took", async () => {
    const home = newHome();
    const folder = await migrated(home, "a");
    writeFileSync(join(folder, "api.sock"), TEXT, { mode: 0o600 });
    const started = await serve({ folder, home, clock: fakeClock(NOW), log: () => undefined });
    if (started.ok) await started.stop();
    expect(started.ok ? [] : codesOf(started.problems)).toEqual(["SOCKET_PATH_OCCUPIED"]);
    hold(folder);
  });

  it("REQ-060/S-5/AC-4 a listen that fails is SOCKET_LISTEN_FAILED with the system's code, and frees the lock", async () => {
    const home = newHome();
    const folder = await migrated(home, "a");
    vi.spyOn(Server.prototype, "listen").mockImplementation(function (this: Server) {
      process.nextTick(() => this.emit("error", Object.assign(new Error("a made-up failure"), { code: "EACCES" })));
      return this;
    });
    const started = await serve({ folder, home, clock: fakeClock(NOW), log: () => undefined });
    if (started.ok) await started.stop();
    expect(started.ok ? [] : started.problems).toMatchObject([{ code: "SOCKET_LISTEN_FAILED", message: expect.stringContaining("EACCES") as string, path: join(folder, "api.sock") }]);
    expect(readdirSync(folder).filter((name) => name.endsWith(".sock"))).toEqual([]);
    hold(folder);
  });
});
