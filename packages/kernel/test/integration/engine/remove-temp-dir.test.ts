import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeTempDir } from "../../../src/engine/sandbox-paths.ts";
import { folderWithFile, freshFolder, lock, modeOf, removeLocked } from "../../support/locked-folders.ts";

const remove: (path: string, warn?: (text: string) => void) => Promise<void> = removeTempDir;

let base = "";
let run = "";
let warnings: string[] = [];
const warn = (text: string): void => {
  warnings.push(text);
};

beforeEach(() => {
  base = freshFolder();
  run = join(base, "run");
  warnings = [];
});

afterEach(() => {
  removeLocked(base);
});

/** A folder outside the run folder that holds a file and the folder `inner`, both folders of mode 0500. */
function lockedOutside(): string {
  const outside = folderWithFile(join(base, "outside"));
  const inner = join(outside, "inner");
  mkdirSync(inner);
  lock(0o500, inner, outside);
  return outside;
}

function expectUntouched(outside: string): void {
  expect(modeOf(outside)).toBe(0o500);
  expect(modeOf(join(outside, "inner"))).toBe(0o500);
  expect(readFileSync(join(outside, "file"), "utf8")).toBe("kept\n");
}

describe("REQ-071/S-1 remove the run folder", () => {
  it("REQ-071/S-1/AC-1 removes a run folder with locked folders at every level, without a warning", async () => {
    folderWithFile(run);
    const ro = folderWithFile(join(run, "ro"));
    const listed = join(run, "listed");
    const deep = folderWithFile(join(listed, "deep"));
    lock(0o500, deep, ro);
    lock(0o400, listed);
    lock(0o500, run);

    await remove(run, warn);

    expect(existsSync(run)).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("REQ-071/S-1/AC-2 canary: a link left in the run folder is removed and never followed", async () => {
    const outside = lockedOutside();
    const ro = folderWithFile(join(run, "ro"));
    symlinkSync(outside, join(run, "link"));
    symlinkSync(outside, join(ro, "link"));
    lock(0o500, ro);

    await remove(run, warn);

    expect(existsSync(run)).toBe(false);
    expectUntouched(outside);
  });

  it("REQ-071/S-1/AC-2 canary: a run folder replaced with a link is not followed, and gives one warning", async () => {
    const outside = lockedOutside();
    const parent = join(base, "parent");
    const link = join(parent, "run");
    mkdirSync(parent);
    symlinkSync(outside, link);
    lock(0o500, parent);

    await remove(link, warn);

    expectUntouched(outside);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(modeOf(parent)).toBe(0o500);
    expect(warnings).toHaveLength(1);
  });

  it("REQ-071/S-1/AC-4 gives one warning, without a name chosen by the agent, and still unlocks the other folders", async () => {
    const closed = folderWithFile(join(run, "closed\nname"));
    const ro = folderWithFile(join(run, "ro"));
    lock(0o000, closed);
    lock(0o500, ro);

    await remove(run, warn);

    expect(warnings).toEqual([`warning: the run folder ${run} cannot be removed (EACCES); remove it by hand\n`]);
    expect(existsSync(ro) ? modeOf(ro) : 0o700).toBe(0o700);
  });
});
