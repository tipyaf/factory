import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect } from "vitest";
import { fingerprintText } from "../../src/gate/fingerprint.ts";
import { testsFingerprint } from "../../src/story/integrity.ts";
import { git } from "./story-repo.ts";
import { run } from "./temp-workspace.ts";

const TEST_FOLDER = "packages/kernel/test";
const HOST_FOLDER = `${TEST_FOLDER}/integration/host/`;
const HOST_FILE = `${HOST_FOLDER}person-probe.test.ts`;
const HOST_TEST = ['import { expect, it } from "vitest";', 'it("REQ-010/S-1/AC-1 person probe", () => { expect(1 + 1).toBe(2); });', ""].join("\n");

/** Commits a host test on the branch of the worktree, as a person would. */
export async function commitHostTest(worktree: string): Promise<void> {
  await mkdir(dirname(join(worktree, HOST_FILE)), { recursive: true });
  await writeFile(join(worktree, HOST_FILE), HOST_TEST);
  await git(["add", "--", HOST_FILE], worktree);
  await git(["commit", "-q", "-m", "test: person probe"], worktree);
}

/** The full object name of the only commit of `branch` with this subject. */
export async function commitWithSubject(root: string, branch: string, subject: string): Promise<string> {
  const rows = (await git(["log", "--format=%H %s", branch], root)).split("\n").filter((row) => row.slice(row.indexOf(" ") + 1) === subject);
  expect(rows, subject).toHaveLength(1);
  return rows[0]?.split(" ")[0] ?? "";
}

/** The paths under `test/` at `commit`, host tests included. */
async function pathsAt(root: string, commit: string): Promise<string[]> {
  return (await git(["ls-tree", "-r", "--name-only", "-z", commit, "--", TEST_FOLDER], root)).split("\0").filter((path) => path !== "");
}

/** Fingerprints by path of the files under `test/` at `commit`, host tests left out. */
export async function testFilesAt(root: string, commit: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const path of (await pathsAt(root, commit)).filter((item) => !item.startsWith(HOST_FOLDER))) {
    const shown = await run("git", ["show", `${commit}:${path}`], root);
    if (shown.code !== 0) throw new Error(`git show ${path} failed: ${shown.stderr}`);
    files[path] = fingerprintText(shown.stdout);
  }
  return files;
}

/** Checks that a step record holds, in place of `fingerprints`, the one fingerprint of the test files at `commit` and that commit. */
export async function expectTestsRecord(root: string, record: Readonly<Record<string, unknown>> | undefined, commit: string): Promise<void> {
  expect(record).toBeDefined();
  expect(record).not.toHaveProperty("fingerprints");
  expect(record?.["tests"]).toEqual({ fingerprint: testsFingerprint(await testFilesAt(root, commit)), commit });
}

/** Checks that the commit holds the host test, so that a fingerprint without it proves it was left out. */
export async function expectHostTestAt(root: string, commit: string): Promise<void> {
  expect(await pathsAt(root, commit)).toContain(HOST_FILE);
}
