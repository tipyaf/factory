import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { computedOn, SCOPE_TABLE_PATH, sortedLines } from "../../support/mac-proof.ts";
import { run, withTempWorkspace, type RunResult } from "../../support/temp-workspace.ts";

const LIST = "scripts/macos-integration-tests.txt";
const HOST_INTEGRITY = "packages/kernel/test/integration/story/integrity-host.test.ts";
const LINE_ALONE = "packages/kernel/test/integration/engine/stop-hook-command.test.ts";
const NO_SIGN = "packages/kernel/test/integration/toolchain/platform-record.test.ts";
const WRAPPER_TEST = "packages/kernel/test/integration/toolchain/invented-wrapper.test.ts";
const WRAPPER_MODULE = "packages/kernel/test/support/invented-repo.ts";
const WRONG_LINE = "packages/kernel/test/integration/toolchain/invented-wrong.test.ts";
// Built by a join so that this file holds no sign itself.
const STORY_REPO_CALL = ["withStoryRepo", "("].join("");

interface GuardRuns {
  /** What the computation of S-1 finds in the copy. */
  readonly needing: readonly string[];
  readonly clean: RunResult;
  readonly cleanList: RunResult;
  readonly withList: RunResult;
  readonly wrongLine: RunResult;
  readonly wrongLineList: RunResult;
  readonly noSigns: RunResult;
}

/** The runs of the guard on one copy without the list, each after one change that is taken back. */
function runOnce(): Promise<GuardRuns> {
  return withTempWorkspace(
    async (root) => {
      const guard = (...args: readonly string[]): Promise<RunResult> => run(process.execPath, ["scripts/check-platform-tests.ts", ...args], root);
      const put = async (path: string, text: string): Promise<void> => {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), text);
      };
      await put(WRAPPER_TEST, "it('runs', async () => {\n  await withInventedRepo(async () => {});\n});\n");
      await put(WRAPPER_MODULE, `export async function withInventedRepo(fn) {\n  await ${STORY_REPO_CALL}fn);\n}\n`);
      const needing = (await computedOn(root)).tests.map(({ path }) => path).sort();
      const clean = await guard();
      const cleanList = await guard("--list");

      await put(LIST, `${LINE_ALONE}\n`);
      const withList = await guard();
      await rm(join(root, LIST));

      await put(WRONG_LINE, "// needs-macos (fails on Linux):\nit('runs', () => {});\n");
      const wrongLine = await guard();
      const wrongLineList = await guard("--list");
      await rm(join(root, WRONG_LINE));

      const table = await readFile(join(root, SCOPE_TABLE_PATH), "utf8");
      const without = table.replace(/^platform_tests:\n(?: .*\n)+/m, "");
      if (without === table) throw new Error("the table of the copy has no `platform_tests`");
      await put(SCOPE_TABLE_PATH, without);
      const noSigns = await guard();
      return { needing, clean, cleanList, withList, wrongLine, wrongLineList, noSigns };
    },
    { omit: [LIST] },
  );
}

let started: Promise<GuardRuns> | undefined;
const runs = (): Promise<GuardRuns> => (started ??= runOnce());
const output = (result: RunResult): string => result.stdout + result.stderr;

describe("check-platform-tests", () => {
  it("REQ-095/S-2/AC-2 passes without the list and prints nothing, and with --list prints the files that need macOS", async () => {
    const { needing, clean, cleanList } = await runs();
    expect(clean).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(cleanList.stderr).toBe("");
    expect(cleanList.code).toBe(0);
    expect(sortedLines(cleanList.stdout)).toEqual(needing);
    expect(needing).toContain(LINE_ALONE);
    expect(needing).not.toContain(NO_SIGN);
  });

  it("REQ-095/S-2/AC-2 refuses a list written again, a line without a reason and a table without signs", async () => {
    const { needing, withList, wrongLine, wrongLineList, noSigns } = await runs();
    expect(withList.code).toBe(1);
    expect(output(withList)).toContain(LIST);
    expect(output(withList)).toMatch(/delete/i);
    for (const result of [wrongLine, wrongLineList]) {
      expect(result.code).toBe(1);
      expect(output(result)).toContain(WRONG_LINE);
      expect(output(result)).toContain("reason");
    }
    // Nobody works on a part of the list.
    expect(sortedLines(wrongLineList.stdout).filter((line) => needing.includes(line))).toEqual([]);
    expect(noSigns.code).toBe(1);
    expect(output(noSigns)).toMatch(/\bsigns\b.*\bmissing\b|\bmissing\b.*\bsigns\b/i);
  });

  it("REQ-043/S-3/AC-2 passes on the files of the repository", async () => {
    expect((await runs()).clean).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("REQ-046/S-4/AC-2 finds the host integrity test", async () => {
    expect(sortedLines((await runs()).cleanList.stdout)).toContain(HOST_INTEGRITY);
  });

  it("REQ-049/S-6/AC-3 reads the support folders: a test that calls a wrapper needs macOS", async () => {
    expect(sortedLines((await runs()).cleanList.stdout)).toContain(WRAPPER_TEST);
  });
});
