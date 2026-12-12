import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, git, withStoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const AT_00 = '{"at":"2026-12-12T10:00:00Z","stage":"specs","target":"REQ-010/S-1","result":"pass"}\n';
const AT_02 = '{"at":"2026-12-12T10:02:00Z","stage":"specs","target":"REQ-010/S-2","result":"pass"}\n';
const AT_03 = '{"at":"2026-12-12T10:03:00Z","stage":"build","target":"REQ-010/S-1","result":"pass"}\n';

describe("REQ-020/S-4 fx state sync merges extended records", () => {
  it("REQ-020/S-4/AC-3 keeps both sides' records in time order", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, GATES), AT_00);
      await git(["commit", "-q", "-am", "state: one record"], repo.root);

      const bare = join(repo.root, "..", "origin.git");
      const other = join(repo.root, "..", "other");
      await git(["clone", "-q", "--bare", repo.root, bare], repo.root);
      await git(["remote", "add", "origin", bare], repo.root);
      await git(["clone", "-q", bare, other], repo.root);
      await git(["config", "user.name", "Ada"], other);
      await git(["config", "user.email", "ada@example.com"], other);
      await writeFile(join(other, GATES), AT_00 + AT_02);
      await git(["commit", "-q", "-am", "ahead"], other);
      await git(["push", "-q", "origin", "main"], other);
      await git(["fetch", "-q", "origin"], repo.root);
      const target = await git(["rev-parse", "HEAD"], other);

      await writeFile(join(repo.root, GATES), AT_00 + AT_03);

      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      expect(await readFile(join(repo.root, GATES), "utf8")).toBe(AT_00 + AT_02 + AT_03);
      expect(result.stdout + result.stderr).toContain(`merged ${GATES}: 1 local records not on origin/main`);
    });
  });
});
