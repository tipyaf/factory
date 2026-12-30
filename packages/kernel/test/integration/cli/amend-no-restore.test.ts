import { mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withArchitectRepo } from "../../support/architect-repo.ts";
import { NPM_SECRET } from "../../support/fake-secrets.ts";
import { appendLine, fx, git, PROJECT_FILES, STEPS, STORY, TARGET } from "../../support/story-repo.ts";

const AMENDMENTS = ".factory/state/amendments.jsonl";
const RECORDS = [STEPS, AMENDMENTS];
const BRANCH = "fx/REQ-010/integration";
const AT = "2026-12-07T10:00:00.000Z";

interface FileState {
  readonly bytes: string;
  readonly modified: number;
}

async function stateOf(root: string, path: string): Promise<FileState> {
  return { bytes: await readFile(join(root, path), "latin1"), modified: (await stat(join(root, path))).mtimeMs };
}

/**
 * REQ-010 committed with a record in each of the two state files, its first story then changed by `sentence`, and the
 * modification times of both files one hour back. No gate of this project asks for a verification, so no agent runs.
 */
async function withAmended(sentence: string, fn: (root: string) => Promise<void>): Promise<void> {
  await withArchitectRepo(async ({ root }) => {
    await appendLine(root, STEPS, { at: AT, level: "L0", target: TARGET, step: "alert", detail: "nothing to hide" });
    await appendLine(root, AMENDMENTS, { at: AT, target: TARGET, reason: "an older amendment", by: "Ada", actor: "user", files: [STORY], regated: [TARGET] });
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "the request"], root);
    const text = await readFile(join(root, STORY), "utf8");
    await writeFile(join(root, STORY), text.replace("Double and half.\n", `Double and half. ${sentence}\n`));
    const hourAgo = new Date(Date.now() - 3_600_000);
    for (const path of RECORDS) await utimes(join(root, path), hourAgo, hourAgo);
    await fn(root);
  }, null, PROJECT_FILES);
}

describe("REQ-083/S-2 a refused amendment writes no record", () => {
  it("REQ-083/S-2/AC-1 an amendment refused for a secret leaves the state files untouched, times included", async () => {
    await withAmended(`The token is ${NPM_SECRET}.`, async (root) => {
      const before = await Promise.all(RECORDS.map((path) => stateOf(root, path)));

      const result = await fx(["--json", "spec", "amend", TARGET, "--reason", "AC-1 names its token"], root);

      expect(result.code, result.stdout + result.stderr).toBe(1);
      const report = JSON.parse(result.stdout) as { readonly problems: readonly { readonly code: string; readonly path?: string }[] };
      expect(report.problems.map((item) => [item.code, item.path])).toEqual([["SECRET_FOUND", STORY]]);
      expect(await Promise.all(RECORDS.map((path) => stateOf(root, path)))).toEqual(before);
    });
  }, 60_000);

  it("REQ-083/S-2/AC-1 an amendment whose commit fails leaves the state files untouched, times included", async () => {
    await withAmended("Halving rounds down.", async (root) => {
      await mkdir(join(root, ".git", "refs", "heads", "fx", "REQ-010"), { recursive: true });
      await writeFile(join(root, ".git", "refs", "heads", `${BRANCH}.lock`), "");
      const before = await Promise.all(RECORDS.map((path) => stateOf(root, path)));

      const result = await fx(["spec", "amend", TARGET, "--reason", "AC-1 states its rounding"], root);

      expect(result.code, result.stdout + result.stderr).not.toBe(0);
      expect(result.stdout + result.stderr).toContain("integration.lock");
      expect(await git(["branch", "--list", BRANCH], root)).toBe("");
      expect(await Promise.all(RECORDS.map((path) => stateOf(root, path)))).toEqual(before);
    });
  }, 60_000);
});
