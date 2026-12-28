import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changedPaths, commitOnto, setBranch, tipOf } from "../../support/state-branch.ts";
import { appendLine, fx, git, jsonLines, PROJECT_FILES, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const CORRECTIONS = ".factory/state/corrections.jsonl";
const L1 = { ".factory/project.yaml": (PROJECT_FILES[".factory/project.yaml"] ?? "").replace("autonomy_level: L0", "autonomy_level: L1") };
const REASON = "fixture spelled apart by hand";

describe("REQ-020/S-6 fx story correct", () => {
  it("REQ-020/S-6/AC-3 records the correction of a landed story", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const commit = await git(["rev-parse", "--short=7", "HEAD"], repo.root);
      const result = await fx(["story", "correct", TARGET, "--reason", REASON, "--cause", "kernel", "--commit", commit], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`corrected ${TARGET}: kernel`);
      const last = (await jsonLines(repo.root, CORRECTIONS)).at(-1);
      expect(last).toMatchObject({ level: "L1", target: TARGET, by: "Ada", reason: REASON, cause: "kernel", commit });
      expect(typeof last?.["at"]).toBe("string");
    }, L1);
  });

  it("REQ-020/S-6/AC-3 refuses a story that has not landed", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const result = await fx(["story", "correct", "REQ-010/S-2", "--reason", REASON, "--cause", "kernel"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("CORRECT_NOT_LANDED");
      expect(await jsonLines(repo.root, CORRECTIONS)).toEqual([]);
    }, L1);
  });

  it("REQ-020/S-6/AC-3 prints one JSON document with --json, options in any order", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const commit = await git(["rev-parse", "--short=7", "HEAD"], repo.root);
      const result = await fx(["story", "correct", TARGET, "--commit", commit, "--cause", "kernel", "--reason", REASON, "--json"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(() => JSON.parse(result.stdout) as unknown).not.toThrow();
      expect((await jsonLines(repo.root, CORRECTIONS)).at(-1)).toMatchObject({ target: TARGET, cause: "kernel", commit });
    }, L1);
  });
});

const INTEGRATION = "fx/REQ-010/integration";
const HAND = "fixed by hand in a1b2c3d";

/** Records `landed` for REQ-010/S-1 in the main checkout and commits the same `steps.jsonl` on a new integration branch; returns its tip. */
async function landedOnBranch(repo: StoryRepo): Promise<string> {
  await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L1", target: TARGET, step: "landed" });
  const main = await git(["rev-parse", "main"], repo.root);
  const tip = await commitOnto(repo.root, main, { [STEPS]: await readFile(join(repo.root, STEPS), "utf8") }, "land(REQ-010/S-1)");
  await setBranch(repo.root, INTEGRATION, tip);
  return tip;
}

describe("REQ-034/S-1 fx story correct commits its record on the integration branch", () => {
  it("REQ-034/S-1/AC-3 commits the correction on the integration branch and leaves the main checkout alone", async () => {
    await withStoryRepo(async (repo) => {
      const t = await landedOnBranch(repo);
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const index = await git(["ls-files", "-s"], repo.root);
      const result = await fx(["story", "correct", TARGET, "--reason", HAND, "--cause", "kernel"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const { tip, parent, subject } = await tipOf(repo.root, INTEGRATION);
      expect(parent).toBe(t);
      expect(subject).toBe(`state(${TARGET}): correction`);
      expect(await changedPaths(repo.root, tip)).toEqual([`A\t${CORRECTIONS}`]);
      expect(result.stdout.split("\n")).toContain(`state committed: ${tip.slice(0, 7)}`);
      const local = await readFile(join(repo.root, CORRECTIONS), "utf8");
      expect(await git(["show", `${tip}:${CORRECTIONS}`], repo.root)).toBe(local.trimEnd());
      expect(await jsonLines(repo.root, CORRECTIONS)).toHaveLength(1);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      expect(await git(["ls-files", "-s"], repo.root)).toBe(index);
      expect((await git(["status", "--porcelain"], repo.root)).split("\n")).toContain(`?? ${CORRECTIONS}`);
    }, L1);
  });

  it("REQ-034/S-1/AC-3 refuses a story not landed and a branch checked out in a worktree, keeping the branch where it was", async () => {
    await withStoryRepo(async (repo) => {
      const t = await landedOnBranch(repo);

      const notLanded = await fx(["story", "correct", "REQ-010/S-2", "--reason", HAND, "--cause", "kernel"], repo.root);
      expect(notLanded.code, notLanded.stdout + notLanded.stderr).toBe(1);
      expect(notLanded.stdout).toContain("CORRECT_NOT_LANDED");
      expect(await jsonLines(repo.root, CORRECTIONS)).toEqual([]);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(t);

      await git(["worktree", "add", "-q", join(repo.root, "..", "second"), INTEGRATION], repo.root);
      const listed = (await git(["worktree", "list", "--porcelain"], repo.root)).split("\n\n").find((entry) => entry.includes(`branch refs/heads/${INTEGRATION}`));
      const path = listed?.split("\n")[0]?.replace(/^worktree /, "") ?? "";
      expect(path).not.toBe("");
      const result = await fx(["story", "correct", TARGET, "--reason", HAND, "--cause", "kernel"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const problem = (result.stdout + result.stderr).split("\n").find((line) => line.includes("STATE_COMMIT_CHECKED_OUT"));
      expect(problem, result.stdout + result.stderr).toContain(path);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(t);
      const corrections = await jsonLines(repo.root, CORRECTIONS);
      expect(corrections).toHaveLength(1);
      expect(corrections[0]).toMatchObject({ target: TARGET, reason: HAND, cause: "kernel" });
    }, L1);
  });
});

describe("REQ-072/S-2 fx story correct names what it closes", () => {
  const CORRECT = ["story", "correct", TARGET, "--reason", REASON, "--cause", "kernel"];
  const ENTRY = "E-0123456789ab";

  it("REQ-072/S-2/AC-6 records the entry it closes and an existing commit", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const commit = await git(["rev-parse", "HEAD"], repo.root);
      const plain = await fx([...CORRECT, "--commit", commit], repo.root);
      expect(plain.code, plain.stdout + plain.stderr).toBe(0);
      const [first] = await jsonLines(repo.root, CORRECTIONS);
      expect(first).toMatchObject({ target: TARGET, commit });
      expect(first).not.toHaveProperty("closes");

      for (const closes of [ENTRY, `${ENTRY}-12`]) {
        const result = await fx([...CORRECT, "--commit", commit, "--closes", closes], repo.root);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        expect((await jsonLines(repo.root, CORRECTIONS)).at(-1)).toMatchObject({ target: TARGET, commit, closes });
      }
    }, L1);
  });

  it("REQ-072/S-2/AC-6 refuses an entry id of another shape and a commit that does not exist", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const steps = await readFile(join(repo.root, STEPS), "utf8");
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const tree = await git(["rev-parse", "HEAD^{tree}"], repo.root);
      const refusals: readonly (readonly [string, readonly string[]])[] = [
        ...["E-123", "E-0123456789AB", `${ENTRY}-0`, `x${ENTRY}`].map((id) => ["CORRECT_CLOSES", ["--commit", head, "--closes", id]] as const),
        // No such commit, a tree, names git would resolve, and a prefix that is too short.
        ...["0123456789abcdef0123456789abcdef01234567", tree, "HEAD", "main", `${head}^{commit}`, head.slice(0, 6)].map(
          (name) => ["CORRECT_COMMIT", ["--commit", name, "--closes", ENTRY]] as const,
        ),
      ];
      for (const [code, options] of refusals) {
        const result = await fx([...CORRECT, ...options], repo.root);
        expect(result.code, `${options.join(" ")}\n${result.stdout}${result.stderr}`).toBe(1);
        expect(result.stdout, options.join(" ")).toContain(code);
      }
      expect(await jsonLines(repo.root, CORRECTIONS)).toEqual([]);
      expect(await readFile(join(repo.root, STEPS), "utf8")).toBe(steps);
    }, L1);
  });
});
