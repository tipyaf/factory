import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { integrationTestsOf, LINUX_CONFIG, listedByVitest, lostFromMac, MACOS_CONFIG, recordedFiles, SCOPE_TABLE_PATH, vitestList } from "../../support/mac-proof.ts";
import { withTempWorkspace } from "../../support/temp-workspace.ts";

const LIST = "scripts/macos-integration-tests.txt";
const FOLDER = "packages/kernel/test/integration/";
const NO_SIGN = `${FOLDER}toolchain/invented-no-sign.test.ts`;
const WITH_LINE = `${FOLDER}toolchain/invented-line.test.ts`;
const WRONG_LINE = `${FOLDER}toolchain/invented-wrong.test.ts`;
const REMOVED = `${FOLDER}cli/sast-rules-match.test.ts`;
const HOST_FILE = `${FOLDER}host/box-recipe.test.ts`;
const MOVED = `${FOLDER}story/box-recipe.test.ts`;
const LINE_ALONE = `${FOLDER}engine/stop-hook-command.test.ts`;
const PLAIN = 'import { it } from "vitest";\nit("runs", () => {});\n';
const LINE = /^\/\/ needs-macos .*\n/m;
const SIGNS_BLOCK = /^platform_tests:\n(?: .*\n)+/m;
// Built by a join, so that this file, which the copy holds too, does not hold the text.
const HELD_BY_NO_FILE = ["text", "that", "no", "file", "holds"].join("-");

/** Writes a file of the copy. It removes the old one first: the copy keeps the modes, and the tests of a story can be read-only. */
async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await rm(join(root, path), { force: true });
  await writeFile(join(root, path), text);
}

/** Writes the file again with what `pattern` finds replaced; throws when it finds nothing. */
async function replaceIn(root: string, path: string, pattern: RegExp, by: string): Promise<void> {
  const text = await readFile(join(root, path), "utf8");
  if (!pattern.test(text)) throw new Error(`${path} does not hold ${String(pattern)}`);
  await put(root, path, text.replace(pattern, by));
}

interface Lists {
  readonly linux: readonly string[];
  readonly macos: readonly string[];
  /** Every integration test file of the copy. */
  readonly present: readonly string[];
  readonly recorded: readonly string[];
  /** What the check of the record names. */
  readonly lost: readonly string[];
}

function listOnce(): Promise<Lists> {
  return withTempWorkspace(
    async (root) => {
      await put(root, NO_SIGN, PLAIN);
      await put(root, WITH_LINE, `// needs-macos (fails on Linux): it is invented\n${PLAIN}`);
      await put(root, LIST, `${NO_SIGN}\n`);
      await rm(join(root, REMOVED));
      await rename(join(root, HOST_FILE), join(root, MOVED));
      await put(root, MOVED, PLAIN);
      await replaceIn(root, LINE_ALONE, LINE, "");
      const [linux, macos] = await Promise.all([listedByVitest(root, LINUX_CONFIG), listedByVitest(root, MACOS_CONFIG)]);
      return { linux, macos, present: await integrationTestsOf(root), recorded: await recordedFiles(root), lost: await lostFromMac(root, macos) };
    },
    { omit: [LIST] },
  );
}

let started: Promise<Lists> | undefined;
const lists = (): Promise<Lists> => (started ??= listOnce());

describe("REQ-095/S-2 the configurations of the two systems follow the computation", () => {
  it("REQ-095/S-2/AC-1 every integration test is in one of the two lists, whatever a list file says", async () => {
    const { linux, macos, present } = await lists();
    expect(present).toContain(NO_SIGN);
    expect(present.filter((path) => !linux.includes(path) && !macos.includes(path))).toEqual([]);
    expect([linux.includes(NO_SIGN), macos.includes(NO_SIGN)]).toEqual([true, false]);
    expect([linux.includes(WITH_LINE), macos.includes(WITH_LINE)]).toEqual([false, true]);
  });

  it("REQ-095/S-2/AC-1 the check of the record names the file moved out of a host folder and the one that lost its line, and no other", async () => {
    const { macos, present, recorded, lost } = await lists();
    for (const path of [REMOVED, HOST_FILE, LINE_ALONE]) expect(recorded).toContain(path);
    expect(lost).toEqual([LINE_ALONE, MOVED]);
    expect(recorded.filter((path) => path !== LINE_ALONE && present.includes(path) && !macos.includes(path))).toEqual([]);
  });

  it("REQ-095/S-2/AC-3 both configurations fail on a refused line, on missing signs and on signs that find nothing, and say which", async () => {
    const faults: readonly { readonly name: string; readonly says: readonly RegExp[]; readonly make: (root: string) => Promise<void> }[] = [
      { name: "a refused line", says: [/invented-wrong\.test\.ts/, /\breason\b/], make: (root) => put(root, WRONG_LINE, `// needs-macos (fails on Linux):\n${PLAIN}`) },
      { name: "missing signs", says: [/\bsigns\b.*\bmissing\b|\bmissing\b.*\bsigns\b/i], make: (root) => replaceIn(root, SCOPE_TABLE_PATH, SIGNS_BLOCK, "") },
      { name: "signs that find nothing", says: [/find nothing/], make: (root) => replaceIn(root, SCOPE_TABLE_PATH, SIGNS_BLOCK, `platform_tests:\n  only: [${HELD_BY_NO_FILE}]\n`) },
    ];
    for (const fault of faults) {
      await withTempWorkspace(
        async (root) => {
          await fault.make(root);
          const results = await Promise.all([LINUX_CONFIG, MACOS_CONFIG].map(async (config) => ({ config, result: await vitestList(root, config) })));
          for (const { config, result } of results) {
            const output = result.stdout + result.stderr;
            const label = `${fault.name}, ${config}`;
            expect(result.code, label).not.toBe(0);
            for (const other of faults) {
              const said = other.says.every((pattern) => pattern.test(output));
              expect(said, `${label}: says ${other.name}\n${output}`).toBe(other === fault);
            }
          }
        },
        { omit: [LIST] },
      );
    }
  });
});
