import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ofStep } from "../../support/adopt-state.ts";
import { realGit } from "../../support/failing-git.ts";
import { CI, CI_FILE, commitByHand, landRefused, named, tipOf } from "../../support/hand-commits.ts";
import { commitOnBranch } from "../../support/integration-commit.ts";
import { onCall, scriptedGit } from "../../support/origin-repo.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  redDone,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const STORY_BRANCH = "fx/REQ-010/S-1";
const INTEGRATION = "fx/REQ-010/integration";
const ROUND_COMMIT = `test(${TARGET}): review`;
/** The red test file plus one failing test that names the finding's criterion. */
const WITH_WHOLE = RED_TEST + 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';

async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = {
    title: "Half is not a whole number",
    severity: "medium",
    criterion: `${TARGET}/AC-2`,
    proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "" },
    class: "fix",
  };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

async function subjects(ref: string, cwd: string): Promise<string[]> {
  return (await git(["log", "--format=%s", ref], cwd)).split("\n");
}

describe("REQ-029/S-3 the story lands only from its own branch", () => {
  it("REQ-029/S-3/AC-2 stops a developer that switches branch", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ git: [["switch", "-c", "evil"]], write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("STORY_BRANCH_MOVED");
      const last = (await targetSteps(repo)).at(-1);
      expect(last?.["step"]).toBe("defect");
      expect(last?.["kind"]).toBe("branch_moved");
      expect(await subjects(STORY_BRANCH, repo.root)).not.toContain(`feat(${TARGET}): green`);
    });
  });

  it("REQ-029/S-3/AC-3 stops a fix round whose test author detaches HEAD", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const tipBefore = await git(["rev-parse", STORY_BRANCH], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ git: [["switch", "--detach"]], write: { [RED_TEST_FILE]: WITH_WHOLE } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await targetSteps(repo);
      expect(steps.at(-1)?.["step"]).toBe("defect");
      expect(steps.at(-1)?.["kind"]).toBe("branch_moved");
      const review = steps.map((record) => record["step"]).lastIndexOf("review");
      expect(review).toBeGreaterThanOrEqual(0);
      expect(steps.slice(review).some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", STORY_BRANCH], repo.root)).toBe(tipBefore);
      expect(await subjects(STORY_BRANCH, repo.root)).not.toContain(ROUND_COMMIT);
      expect(await subjects("HEAD", worktree)).not.toContain(ROUND_COMMIT);
    }, REVIEW_ON);
  });

  it("REQ-029/S-3/AC-4 refuses to land a story whose worktree left its branch", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await git(["switch", "-q", "--detach"], worktree);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("STORY_BRANCH_MOVED");
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
    });
  });

  it("REQ-029/S-3/AC-5 refuses to land a reviewed story without the round's commit", async () => {
    await withStoryRepo(async (repo) => {
      await reviewed(repo);
      // The round's record carries the fingerprint of the tests, here that of the red commit: no test changed.
      const red = (await targetSteps(repo)).find((record) => record["step"] === "red");
      expect(red?.["tests"]).toBeDefined();
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_red", tests: red?.["tests"] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_fixed" });
      const result = await fx(["story", "land", TARGET], repo.root);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("STORY_BRANCH_MOVED");
      expect(output).toContain(ROUND_COMMIT);
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
    }, REVIEW_ON);
  });
});

/** Adds `CI_FILE` to the index of the worktree. */
async function stageCi(worktree: string): Promise<void> {
  await mkdir(dirname(join(worktree, CI_FILE)), { recursive: true });
  await writeFile(join(worktree, CI_FILE), CI[CI_FILE]);
  await git(["add", "--", CI_FILE], worktree);
}

/** Merges `branch` into the story branch, as a person would. */
async function mergeInto(worktree: string, branch: string): Promise<void> {
  await git(["merge", "-q", "--no-ff", "-m", `merge ${branch}`, `refs/heads/${branch}`], worktree);
}

describe("REQ-078/S-2 a merge on the story branch is judged by what the merge commit changes", () => {
  it("REQ-078/S-2/AC-4 lands a story that merged the integration branch and main, whatever they bring", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await commitOnBranch(repo.root, { "docs/integration.md": "Integration.\n" });
      const added = "packages/kernel/test/unit/main.test.ts";
      await commitByHand(repo.root, "docs: main", { "docs/main.md": "Main.\n" });
      await commitByHand(repo.root, "test: main", { [added]: "// main\n" });
      await git(["rm", "-q", "--", added], repo.root);
      await git(["commit", "-q", "-m", "test: main takes it back"], repo.root);
      for (const branch of [INTEGRATION, "main"]) await mergeInto(worktree, branch);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
      expect(await git(["show", `refs/heads/${INTEGRATION}:docs/main.md`], repo.root)).toBe("Main.");
    });
  });

  it("REQ-078/S-2/AC-4 refuses a merge that adds a file itself, and a merge of three parents", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await commitOnBranch(repo.root, { "docs/integration.md": "Integration.\n" });
      await git(["merge", "-q", "--no-ff", "--no-commit", `refs/heads/${INTEGRATION}`], worktree);
      await stageCi(worktree);
      await git(["commit", "-q", "-m", "merge integration"], worktree);
      const merge = await git(["rev-parse", "HEAD"], worktree);
      const { output } = await landRefused(repo);
      expect(output).toContain(`${named(merge, "merge integration")}changes ${CI_FILE}, outside what its author may write`);
      expect(output).not.toContain("docs/integration.md");
    });

    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const sides: string[] = [];
      for (const side of ["side one", "side two"]) sides.push(await git(["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", side], worktree));
      await stageCi(worktree);
      const tree = await git(["write-tree"], worktree);
      const octopus = await git(["commit-tree", tree, ...["HEAD", ...sides].flatMap((parent) => ["-p", parent]), "-m", "merge all"], worktree);
      await git(["reset", "-q", "--hard", octopus], worktree);
      const { output } = await landRefused(repo);
      expect(output).toContain(`${named(octopus, "merge all")}is a merge of more than two parents, whose own changes cannot be read`);
    });
  });
});

describe("REQ-078/S-2 the landing merges the commit that it judged", () => {
  it("REQ-078/S-2/AC-6 lands the story branch, not a tag of the same name", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const tip = await tipOf(repo.root, STORY_BRANCH);
      const child = await commitByHand(worktree, "chore: child", CI);
      await git(["reset", "-q", "--hard", tip], worktree);
      await git(["tag", STORY_BRANCH, child], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const files = (await git(["ls-tree", "-r", "--name-only", `refs/heads/${INTEGRATION}`], repo.root)).split("\n");
      expect(files).toContain(MATH_FILE);
      expect(files).not.toContain(CI_FILE);
    });
  });

  it("REQ-078/S-2/AC-6 merges nothing when the story branch moves after its commits were read", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const judged = await tipOf(repo.root, STORY_BRANCH);
      const before = await tipOf(repo.root, INTEGRATION);
      const move = onCall('*" --remerge-diff "*', `'${realGit()}' -C '${worktree}' commit -q --allow-empty -m moved >/dev/null 2>&1`);
      const result = await fx(["story", "land", TARGET], repo.root, await scriptedGit(join(repo.root, "..", "fake-git"), { before: move }));
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain(`STORY_BRANCH_MOVED the story branch ${STORY_BRANCH} is no longer at ${judged.slice(0, 7)}, the commit that was checked`);
      expect(await ofStep(repo.root, "defect")).toMatchObject([{ kind: "branch_moved" }]);
      expect(await tipOf(repo.root, STORY_BRANCH)).not.toBe(judged);
      expect(await tipOf(repo.root, INTEGRATION)).toBe(before);
    });

    // A branch that has another name, before the landing or while it reads the commits, is a moved branch too.
    for (const during of [false, true]) {
      await withStoryRepo(async (repo) => {
        const worktree = await greenDone(repo);
        const before = await tipOf(repo.root, INTEGRATION);
        const rename = onCall('*" --remerge-diff "*', `'${realGit()}' -C '${worktree}' branch -m '${STORY_BRANCH}' moved >/dev/null 2>&1`);
        if (!during) await git(["branch", "-m", STORY_BRANCH, "moved"], worktree);
        const env = during ? await scriptedGit(join(repo.root, "..", "fake-git"), { before: rename }) : {};
        const result = await fx(["story", "land", TARGET], repo.root, env);
        expect(result.code, result.stdout + result.stderr).toBe(1);
        expect(result.stdout).toContain("STORY_BRANCH_MOVED");
        expect(await ofStep(repo.root, "defect")).toMatchObject([{ kind: "branch_moved" }]);
        expect(await tipOf(repo.root, INTEGRATION)).toBe(before);
      });
    }
  });

  it("REQ-078/S-2/AC-6 checks the diff from the integration branch, not from a tag of the same name", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const pattern = ["eslint", "disable"].join("-");
      const tip = await commitByHand(worktree, "chore: by hand", { "packages/kernel/src/rough.ts": `/* ${pattern} */\nexport const rough = 1;\n` });
      await git(["tag", INTEGRATION, tip], repo.root);
      const { output } = await landRefused(repo);
      expect(output).toContain("forbidden patterns");
    });
  });
});
