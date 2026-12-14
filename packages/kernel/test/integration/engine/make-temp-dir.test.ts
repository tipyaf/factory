import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "../../../src/engine/sandbox-paths.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

/** Runs `makeTempDir`, schedules any folder it made for removal, and gives the error it rejected with, if any. */
async function rejection(parent: string, fallback: string): Promise<NodeJS.ErrnoException | null> {
  try {
    dirs.push(await makeTempDir(parent, fallback));
    return null;
  } catch (error) {
    return error as NodeJS.ErrnoException;
  }
}

/** A fresh folder outside the home folder and outside `/private/var/folders`, where the process's own `TMPDIR` often lies. */
async function freshFolder(prefix: string): Promise<string> {
  const own = await realpath(tmpdir());
  const base = own.startsWith("/private/var/folders") || own.startsWith(homedir()) ? "/private/tmp" : own;
  const dir = await realpath(await mkdtemp(join(base, prefix)));
  dirs.push(dir);
  return dir;
}

async function unwritableFolder(): Promise<string> {
  const dir = await freshFolder("fx-parent-");
  await chmod(dir, 0o500);
  return dir;
}

describe("REQ-026/S-2 the run's temporary folder", () => {
  it("REQ-026/S-2/AC-4 falls back to the fallback folder when the parent cannot be written", async () => {
    const parent = await unwritableFolder();
    const fallback = await freshFolder("fx-fallback-");

    const made = await makeTempDir(parent, fallback);
    dirs.push(made);

    expect(dirname(made)).toBe(fallback);
    expect(existsSync(made)).toBe(true);
    await writeFile(join(made, "probe.txt"), "probe");
    expect(await readdir(made)).toEqual(["probe.txt"]);
    expect(await readdir(parent)).toEqual([]);
  });

  it("REQ-026/S-2/AC-4 uses a writable parent and makes nothing under the fallback", async () => {
    const parent = await freshFolder("fx-parent-");
    const fallback = await freshFolder("fx-fallback-");

    const made = await makeTempDir(parent, fallback);
    dirs.push(made);

    expect(dirname(made)).toBe(parent);
    expect(existsSync(made)).toBe(true);
    expect(await readdir(fallback)).toEqual([]);
  });

  it("REQ-026/S-2/AC-4 rejects with the parent's error for a fallback in the home folder, in /private/var/folders or relative, and with ENOENT for a missing parent", async () => {
    const parent = await unwritableFolder();
    const tag = randomUUID();
    const inHome = join(homedir(), `fx-fallback-${tag}`);
    const relativeFallback = `fx-fallback-${tag}`;
    // The Darwin user temporary folder, written `/var//folders/<…>/T`: inside `/private/var/folders` once normalised.
    const userTemp = execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim().replace(/\/$/, "").replace("/var/folders", "/var//folders");
    for (const fallback of [inHome, "/private/var/folders", join("/private/var/folders", `fx-fallback-${tag}`), userTemp, relativeFallback]) {
      const error = await rejection(parent, fallback);
      expect(["EPERM", "EACCES"], fallback).toContain(error?.code);
    }
    expect(existsSync(inHome)).toBe(false);
    expect(existsSync(resolve(relativeFallback))).toBe(false);
    expect(await readdir(parent)).toEqual([]);

    const fallback = await freshFolder("fx-fallback-");
    const missing = join(fallback, "missing", "parent");
    const error = await rejection(missing, fallback);
    expect(error?.code).toBe("ENOENT");
    expect(await readdir(fallback)).toEqual([]);
  });
});
