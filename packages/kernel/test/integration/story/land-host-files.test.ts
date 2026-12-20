import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, git, greenDone, jsonLines, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const HELPER_FILE = "packages/kernel/test/integration/host/person-helper.ts";
const HELPER = "export function personHelper(n: number): number {\n  return n * 2;\n}\n";
const HOST_FILE = "packages/kernel/test/integration/host/person-probe.test.ts";
const HOST_TEST = [
  'import { expect, it } from "vitest";',
  'import { personHelper } from "./person-helper.ts";',
  'it("REQ-010/S-1/AC-1 person probe", () => { expect(personHelper(2)).toBe(4); });',
  "",
].join("\n");

async function commitAs(worktree: string, subject: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(worktree, path)), { recursive: true });
    await chmod(join(worktree, path), 0o644).catch(() => undefined);
    await writeFile(join(worktree, path), text);
  }
  await git(["add", "--", ...Object.keys(files)], worktree);
  await git(["commit", "-q", "-m", subject], worktree);
}

describe("REQ-049/S-1 a story with a person's host helper commit and the landing", () => {
  it("REQ-049/S-1/AC-4 a story with a person's host helper commit lands", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await commitAs(worktree, "test(REQ-010/S-1): person helper", { [HELPER_FILE]: HELPER });
      await commitAs(worktree, "test(REQ-010/S-1): person host test", { [HOST_FILE]: HOST_TEST });
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "pass", problems: [] });
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "landed", target: TARGET });
    });
  });
});
