import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, git, greenDone, jsonLines, REQ, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const RAW = ".factory/state/raw/run-1.jsonl";

describe("REQ-006/S-6 state records committed with the landing", () => {
  it("REQ-006/S-6/AC-2 the landing commits the state records on the integration branch", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      await mkdir(join(repo.root, ".factory/state/raw"), { recursive: true });
      await writeFile(join(repo.root, RAW), "{}\n");
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", INTEGRATION], repo.root)).toBe(`state(${TARGET}): records`);
      const parents = await git(["log", "-1", "--format=%P", INTEGRATION], repo.root);
      expect(parents.split(" ")).toHaveLength(1);
      expect(await git(["log", "-1", "--format=%s", parents], repo.root)).toBe(`land(${TARGET})`);
      const steps = await readFile(join(repo.root, STEPS), "utf8");
      expect(await git(["show", `${INTEGRATION}:${STEPS}`], repo.root)).toBe(steps.trim());
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "landed", target: TARGET });
      expect(await git(["show", `${INTEGRATION}:${REQ}/checklists/build-S-1.yaml`], repo.root)).toBe(
        (await readFile(join(repo.root, REQ, "checklists/build-S-1.yaml"), "utf8")).trim(),
      );
      expect(await git(["ls-tree", "-r", "--name-only", INTEGRATION, "--", ".factory/state/raw"], repo.root)).toBe("");
    });
  });

  it("REQ-006/S-6/AC-3 the state commit leaves the main checkout's branch, HEAD and index alone", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const branch = await git(["branch", "--show-current"], repo.root);
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", INTEGRATION], repo.root)).toBe(`state(${TARGET}): records`);
      expect(await git(["branch", "--show-current"], repo.root)).toBe(branch);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      expect(await git(["diff", "--cached", "--name-only"], repo.root)).toBe("");
    });
  });
});
