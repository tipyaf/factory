import { mkdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { removeTempDir } from "../../../src/engine/sandbox-paths.ts";
import { folderWithFile, freshFolder, lock, modeOf, removeLocked } from "../../support/locked-folders.ts";

const remove: (path: string, warn?: (text: string) => void) => Promise<void> = removeTempDir;

/** The exchange to make, once, right after the folder that holds `ro` was listed. */
const swap: { make: (() => void) | null } = { make: null };

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const readdir = async (...args: unknown[]): Promise<unknown> => {
    const entries = await (real.readdir as (...given: unknown[]) => Promise<readonly (string | { readonly name: string })[]>)(...args);
    const make = swap.make;
    if (make !== null && entries.some((entry) => (typeof entry === "string" ? entry : entry.name) === "ro")) {
      swap.make = null;
      make();
    }
    return entries;
  };
  return { ...real, readdir };
});

let base = "";

afterEach(() => {
  swap.make = null;
  removeLocked(base);
});

describe("REQ-071/S-1 a folder replaced during the walk", () => {
  it("REQ-071/S-1/AC-3 canary: a folder replaced with a link right after its listing leads nowhere", async () => {
    base = freshFolder();
    const outside = join(base, "outside");
    const outsideRo = folderWithFile(join(outside, "ro"));
    const run = join(base, "run");
    const a = join(run, "a");
    mkdirSync(run);
    const ro = folderWithFile(join(a, "ro"));
    lock(0o500, outsideRo, ro, a);
    let swapped = false;
    swap.make = () => {
      renameSync(a, join(run, "moved"));
      symlinkSync(outside, a);
      swapped = true;
    };

    // The renamed folder may stay locked: the warning it then gives is not looked at here.
    await remove(run, () => undefined);

    expect(swapped).toBe(true);
    expect(modeOf(outsideRo)).toBe(0o500);
    expect(readFileSync(join(outsideRo, "file"), "utf8")).toBe("kept\n");
  });
});
