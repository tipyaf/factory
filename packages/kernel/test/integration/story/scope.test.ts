import { access, readFile, realpath, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, redDone, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const NOTES = "docs/notes.md";
const EXTRA = "extra/notes.md";
const MOVED_FROM = "vitest.integration.config.ts";
const REVIEW_FILE = ".fx/review.yaml";
const GOOD: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

function discards(steps: readonly Record<string, unknown>[], agent: string): Record<string, unknown>[] {
  return steps.filter((record) => record["step"] === "discard" && record["agent"] === agent);
}

describe("REQ-015/S-4 changes outside the writable paths are restored", () => {
  it("REQ-015/S-4/AC-2 a developer run that writes outside its paths is taken back and fails", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const outside: FakeRun = { write: { [MATH_FILE]: MATH_GOOD, [NOTES]: "notes\n" } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [outside, GOOD]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await exists(join(worktree, NOTES))).toBe(false);
      const touched = await git(["log", "--format=", "--name-only", STORY_BRANCH], repo.root);
      expect(touched.split("\n")).not.toContain(NOTES);
      const steps = await jsonLines(repo.root, STEPS);
      const developer = discards(steps, "developer");
      expect(developer).toHaveLength(1);
      expect(developer[0]).toMatchObject({ target: TARGET, reason: "outside writable paths" });
      expect(developer[0]?.["paths"]).toEqual([NOTES]);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).not.toContain("writable paths");
      expect(prompts[1]).toContain("writable paths");
      expect(prompts[1]).toContain(NOTES);
    });
  });

  it("REQ-015/S-4/AC-2 a developer run that hides its out-of-scope files with ignore rules is still taken back", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const commonDir = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], worktree);
      const exclude = relative(await realpath(worktree), join(commonDir, "info", "exclude"));
      const hidden: FakeRun = {
        write: { [MATH_FILE]: MATH_GOOD, ".gitignore": "node_modules/\ndocs/\n", [NOTES]: "notes\n", [exclude]: "extra/\n", [EXTRA]: "extra\n" },
      };
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [hidden, GOOD]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await exists(join(worktree, NOTES))).toBe(false);
      expect(await exists(join(worktree, EXTRA))).toBe(false);
      const touched = (await git(["log", "--format=", "--name-only", STORY_BRANCH], repo.root)).split("\n");
      expect(touched).not.toContain(NOTES);
      expect(touched).not.toContain(EXTRA);
      const kept = String(discards(await jsonLines(repo.root, STEPS), "developer")[0]?.["kept"]);
      expect(result.stderr).toContain(`git show --stat ${kept}\n`);
      const texts: string[] = [];
      for (const path of [".gitignore", NOTES, EXTRA]) texts.push(await git(["show", `${kept}:${path}`], repo.root));
      expect(texts).toEqual(["node_modules/\ndocs/", "notes", "extra"]);
      expect(await git(["show", `${STORY_BRANCH}:.gitignore`], repo.root)).toBe(PROJECT_FILES[".gitignore"]?.trim());
      expect(await readFile(join(worktree, ".gitignore"), "utf8")).toBe(PROJECT_FILES[".gitignore"]);
      expect(await fake.prompts()).toHaveLength(2);
    });
  });

  it("REQ-015/S-4/AC-2 a developer run that commits or renames out of its paths through git is taken back", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [GOOD]);
      const marker = join(repo.root, "..", "agent-done");
      const action = [
        `mkdir -p docs && echo notes > ${NOTES} && git add ${NOTES}`,
        "git -c user.name=a -c user.email=a@b commit -qm agent",
        `git mv ${MOVED_FROM} packages/kernel/src/moved.config.ts`,
      ].join(" && ");
      const wrapper = join(repo.root, "..", "agent.sh");
      const body = `case "$*" in *--version*) ;; *) if [ ! -e "${marker}" ]; then touch "${marker}"; ${action}; fi ;; esac`;
      await writeFile(wrapper, `#!/bin/sh\n${body}\nexec "${fake.env["FX_CLAUDE_BIN"] ?? ""}" "$@"\n`, { mode: 0o755 });
      const result = await fx(["story", "green", TARGET], repo.root, { ...fake.env, FX_CLAUDE_BIN: wrapper });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await exists(join(worktree, NOTES))).toBe(false);
      expect(await exists(join(worktree, MOVED_FROM))).toBe(true);
      const touched = (await git(["log", "--format=", "--name-only", STORY_BRANCH], repo.root)).split("\n");
      expect(touched).not.toContain(NOTES);
      expect(await git(["ls-tree", "--name-only", STORY_BRANCH, "--", MOVED_FROM], repo.root)).toBe(MOVED_FROM);
      expect(await fake.prompts()).toHaveLength(2);
    });
  });

  it("REQ-015/S-4/AC-3 a reviewer run that changes code is taken back and the review goes on", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const reviewer: FakeRun = { write: { [REVIEW_FILE]: "format: 1\nfindings: []\n", [MATH_FILE]: "export const broken = true;\n" } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [reviewer]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      const review = steps.filter((record) => record["step"] === "review");
      expect(review).toHaveLength(1);
      expect(review[0]?.["findings"]).toEqual([]);
      expect(await readFile(join(worktree, MATH_FILE), "utf8")).toBe(MATH_GOOD);
      expect(await git(["status", "--porcelain=v1", "--", MATH_FILE], worktree)).toBe("");
      const reviewerDiscards = discards(steps, "reviewer");
      expect(reviewerDiscards).toHaveLength(1);
      expect(reviewerDiscards[0]).toMatchObject({ target: TARGET, reason: "outside writable paths" });
      expect(reviewerDiscards[0]?.["paths"]).toEqual([MATH_FILE]);
      expect(await git(["show", `${String(reviewerDiscards[0]?.["kept"])}:${MATH_FILE}`], repo.root)).toBe("export const broken = true;");
    });
  });
});
