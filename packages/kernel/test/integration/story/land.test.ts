import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { exists } from "../../../src/loop/util.ts";
import { fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, redDone, RED_TEST, RED_TEST_FILE, REQ, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const STORY_BRANCH = "fx/REQ-010/S-1";

describe("REQ-004/S-6 commit order check and landing", () => {
  it("REQ-004/S-6/AC-1 a clean story lands on the integration branch", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
      expect(await git(["log", "-1", "--format=%P", `${INTEGRATION}^`], repo.root)).toBe(`${before} ${await git(["rev-parse", STORY_BRANCH], repo.root)}`);
      expect(await git(["show", `${INTEGRATION}:${MATH_FILE}`], repo.root)).toBe(MATH_GOOD.trim());
      const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "pass", problems: [] });
      const checklist = await git(["status", "--porcelain", "--", `${REQ}/checklists/build-S-1.yaml`], repo.root);
      expect(checklist).toBe(`?? ${REQ}/checklists/build-S-1.yaml`);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "landed", target: TARGET, level: "L0" });
      expect(await exists(worktree)).toBe(false);
      expect(await git(["branch", "--show-current"], repo.root)).toBe("main");
    });
  });

  it("REQ-004/S-6/AC-2 a green commit that edits a test breaks the commit order", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await chmod(join(worktree, RED_TEST_FILE), 0o644);
      await writeFile(join(worktree, RED_TEST_FILE), RED_TEST.replace("toBe(2)", "toBe(4)"));
      await mkdir(join(worktree, "packages/kernel/src"), { recursive: true });
      await writeFile(join(worktree, MATH_FILE), MATH_GOOD);
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", "feat(REQ-010/S-1): green"], worktree);
      const green = (await git(["rev-parse", "HEAD"], worktree)).slice(0, 7);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(`COMMIT_ORDER ${green} "feat(REQ-010/S-1): green" changes ${RED_TEST_FILE}`);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
    });
  });

  it("REQ-004/S-6/AC-3 a merge conflict becomes a defect and leaves the integration branch unchanged", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const other = join(repo.root, "..", "other");
      await git(["worktree", "add", "-q", other, INTEGRATION], repo.root);
      await mkdir(join(other, "packages/kernel/src"), { recursive: true });
      await writeFile(join(other, MATH_FILE), "export const double = 2;\n");
      await git(["add", "-A"], other);
      await git(["commit", "-q", "-m", "concurrent change"], other);
      await git(["worktree", "remove", "--force", other], repo.root);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(MATH_FILE);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "conflict", target: TARGET });
      expect(await git(["status", "--porcelain", "--", "packages"], repo.root)).toBe("");
    });
  });
});

describe("REQ-008/S-6 build checks at landing", () => {
  it("REQ-008/S-6/AC-5 the landing records the profile, forbidden pattern and source folder items", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const checklist = parse(await readFile(join(repo.root, REQ, "checklists", "build-S-1.yaml"), "utf8")) as { items: { id: string; state: string }[] };
      const states = Object.fromEntries(checklist.items.map((item) => [item.id, item.state]));
      expect(states).toMatchObject({ "profile-rules-pass": "covered", "no-forbidden-pattern": "covered", "sources-classified": "covered" });
      expect(states).not.toHaveProperty("typecheck-lint-clean");
      const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "pass", problems: [] });
    });
  });
});
