import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { computedOn, integrationTestsOf, LINUX_CONFIG, listedByVitest, MACOS_CONFIG } from "../../support/mac-proof.ts";
import { withTempWorkspace } from "../../support/temp-workspace.ts";

const FOLDER = "packages/kernel/test/integration/toolchain/";
const WITH_SYSTEM = `${FOLDER}invented-platform.test.ts`;
const WITH_MAC_NAME = `${FOLDER}invented-darwin.test.ts`;
const NO_SIGN = `${FOLDER}invented-no-sign.test.ts`;
// Built by a join, so that this file does not hold the signs itself.
const SYSTEM_SIGN = ["process", "platform"].join(".");
const MAC_SIGN = ["DAR", "WIN"].join("");
const PLAIN = 'import { it } from "vitest";\nit("runs", () => {});\n';
/** The tests of a discard and those of the watcher, by file name: the folder of the second one can change. */
const DISCARD = "discard-copy.test.ts";
const WATCHER = "watch-run.test.ts";
const TOP_OF_HOST = /^(?:packages\/[^/]+|scripts)\/test\/integration\/host\/[^/]+\.test\.ts$/;

/** Writes a file of the copy. It removes the old one first: the copy keeps the modes, and the tests of a story can be read-only. */
async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await rm(join(root, path), { force: true });
  await writeFile(join(root, path), text);
}

interface Lists {
  readonly linux: readonly string[];
  readonly macos: readonly string[];
  /** Every integration test file of the copy. */
  readonly present: readonly string[];
  /** What the macOS list must hold: what the computation gives as needing macOS or for both, and the top of the host folders. */
  readonly expected: readonly string[];
  readonly discard: string;
  readonly watcher: string;
}

function pathOf(present: readonly string[], name: string): string {
  const [path, ...others] = present.filter((file) => basename(file) === name);
  if (path === undefined || others.length > 0) throw new Error(`the copy does not hold one ${name}`);
  return path;
}

/** The lists of a copy of the repository, after `change`, which gets the paths of the tests of a discard and of the watcher. */
function listsAfter(change: (root: string, named: readonly string[]) => Promise<void>): Promise<Lists> {
  return withTempWorkspace(async (root) => {
    const before = await integrationTestsOf(root);
    const discard = pathOf(before, DISCARD);
    const watcher = pathOf(before, WATCHER);
    await change(root, [discard, watcher]);
    const [linux, macos] = await Promise.all([listedByVitest(root, LINUX_CONFIG), listedByVitest(root, MACOS_CONFIG)]);
    const present = await integrationTestsOf(root);
    const groups: { readonly tests: readonly { readonly path: string }[]; readonly both?: readonly { readonly path: string }[] } = await computedOn(root);
    const computed = [...groups.tests, ...(groups.both ?? [])].map(({ path }) => path);
    const expected = [...new Set([...computed, ...present.filter((path) => TOP_OF_HOST.test(path))])].sort();
    return { linux, macos, present, expected, discard, watcher };
  });
}

let startedWithSigns: Promise<Lists> | undefined;
const withSigns = (): Promise<Lists> =>
  (startedWithSigns ??= listsAfter(async (root) => {
    await put(root, WITH_SYSTEM, `${PLAIN}export const system = ${SYSTEM_SIGN};\n`);
    await put(root, WITH_MAC_NAME, `${PLAIN}export const ${MAC_SIGN} = true;\n`);
    await put(root, NO_SIGN, PLAIN);
  }));

let startedWithoutSigns: Promise<Lists> | undefined;
const withoutSigns = (): Promise<Lists> =>
  (startedWithoutSigns ??= listsAfter(async (root, named) => {
    for (const path of named) await put(root, path, PLAIN);
  }));

describe("REQ-095/S-3 the proof on the Mac runs the files for both systems", () => {
  it("REQ-095/S-3/AC-2 lists a file for both systems in the two configurations, and a file without a sign for Linux alone", async () => {
    const { linux, macos, discard, watcher } = await withSigns();
    for (const path of [WITH_SYSTEM, WITH_MAC_NAME, discard, watcher]) {
      expect.soft([linux.includes(path), macos.includes(path)], path).toEqual([true, true]);
    }
    expect.soft([linux.includes(NO_SIGN), macos.includes(NO_SIGN)], NO_SIGN).toEqual([true, false]);
  });

  it("REQ-095/S-3/AC-2 names no file by hand: without their sign and their line, the two files leave the proof on the Mac", async () => {
    const { macos, discard, watcher } = await withoutSigns();
    expect([discard, watcher].filter((path) => macos.includes(path) && !TOP_OF_HOST.test(path))).toEqual([]);
  });

  it("REQ-095/S-3/AC-2 gives the Mac exactly what the computation and the host folders give, and loses no file", async () => {
    for (const { linux, macos, present, expected } of [await withSigns(), await withoutSigns()]) {
      expect.soft(macos).toEqual(expected);
      expect.soft(present.filter((path) => !linux.includes(path) && !macos.includes(path))).toEqual([]);
    }
  });
});
