import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ofStep } from "../../support/adopt-state.ts";
import { realGit } from "../../support/failing-git.ts";
import { CI, CI_FILE, commitByHand, landRefused, named, tipOf } from "../../support/hand-commits.ts";
import { commitOnBranch, OTHER_TEST, OTHER_TEST_FILE } from "../../support/integration-commit.ts";
import { onCall, scriptedGit } from "../../support/origin-repo.ts";
import {
  appendLine,
  fakeClaude,
  FIXTURES,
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
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { commitWithSubject } from "../../support/tests-record.ts";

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

const EVIL = "evil";
const EVIL_BRANCH: FakeRun["git"] = [["switch", "-c", EVIL]];
const STRAY = "chore: stray";
const RULING_FILE = ".fx/ruling.yaml";
const NO_DELAYS = { [PROJECT]: `${PROJECT_FILES[PROJECT] ?? ""}  infra_retry_delays_ms: [0, 0, 0]\n` };
const REVIEW_NO_DELAYS = { [PROJECT]: `${REVIEW_ON[PROJECT]}  infra_retry_delays_ms: [0, 0, 0]\n` };
const USAGE_LIMIT: FakeRun = { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 };
const CRASH: FakeRun = { output: "/dev/null", exit: 1 };
/** The disputed test, edited and still failing: `math.ts` does not exist yet. */
const EDITED_TEST = RED_TEST.replace("expect(double(2)).toBe(4)", "expect(double(3)).toBe(6)");

interface Stepped {
  readonly code: number;
  readonly output: string;
  readonly prompts: readonly string[];
  /** The tip of the story branch before the step. */
  readonly before: string;
}

/** Runs one `fx story` command on REQ-010/S-1 with stand-in agents. */
async function stepWith(repo: StoryRepo, step: string, runs: readonly FakeRun[]): Promise<Stepped> {
  const before = await tipOf(repo.root, STORY_BRANCH);
  const fake = await fakeClaude(join(repo.root, "..", `fake-${step}`), runs);
  const result = await fx(["story", step, TARGET], repo.root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts(), before };
}

async function started(repo: StoryRepo): Promise<void> {
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
}

/** Records an open dispute 1 about the first test of the red. */
async function disputed(repo: StoryRepo): Promise<void> {
  const about = { test: RED_TEST_FILE, title: `${TARGET}/AC-1 doubles`, criterion: `${TARGET}/AC-1`, claim: "The test expects a triple.", evidence: "expected 4 to be 6" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "dispute", n: 1, ...about });
}

function ruling(verdict: "accepted" | "rejected"): string {
  return `format: 1\nverdict: ${verdict}\nreason: The AC asks for a double.\n`;
}

/** The story branch is at `tip`, and none of its commits holds `path`. */
async function expectNoCommit(repo: StoryRepo, tip: string, path: string): Promise<void> {
  expect(await tipOf(repo.root, STORY_BRANCH)).toBe(tip);
  await expectNotHeld(repo, path);
}

/** No commit of the story branch holds `path`, those that only a merge brings included. */
async function expectNotHeld(repo: StoryRepo, path: string): Promise<void> {
  expect(await git(["log", "--full-history", "--format=%H", `refs/heads/${STORY_BRANCH}`, "--", path], repo.root)).toBe("");
}

/** The step stopped on a moved branch: exit 1, the problem shown, and one `branch_moved` defect as the last record. */
async function expectMoved(repo: StoryRepo, result: Stepped): Promise<void> {
  expect(result.code, result.output).toBe(1);
  expect(result.output).toContain("STORY_BRANCH_MOVED");
  expect(await ofStep(repo.root, "defect"), result.output).toMatchObject([{ kind: "branch_moved" }]);
  expect((await targetSteps(repo)).at(-1)?.["step"]).toBe("defect");
}

/** The step stopped on a moved branch, a `backup/` tag that a problem names points at the tip before the run, and no pause is recorded. */
async function expectTipKept(repo: StoryRepo, result: Stepped): Promise<void> {
  await expectMoved(repo, result);
  const tags = (await git(["for-each-ref", "--points-at", result.before, "--format=%(refname:lstrip=2)", "refs/tags/backup/"], repo.root)).split("\n").filter((tag) => tag !== "");
  expect(tags).not.toEqual([]);
  expect(tags.some((tag) => result.output.includes(tag)), result.output).toBe(true);
  expect(await ofStep(repo.root, "paused")).toEqual([]);
}

describe("REQ-078/S-3 a developer run that is paused or fails leaves no commit", () => {
  it("REQ-078/S-3/AC-1 undoes the commit of a paused developer, and the story lands without its file", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const paused = await stepWith(repo, "run", [{ ...USAGE_LIMIT, write: CI, commit: STRAY }]);
      expect(paused.code, paused.output).toBe(1);
      expect(paused.output).toContain("USAGE_LIMIT");
      await expectNoCommit(repo, paused.before, CI_FILE);

      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "paused", until: "2000-01-01T00:00:00.000Z" });
      const good = await fakeClaude(join(repo.root, "..", "fake-good"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const landed = await fx(["story", "run", TARGET], repo.root, good.env);
      expect(landed.code, landed.stdout + landed.stderr).toBe(0);
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
      const files = (await git(["ls-tree", "-r", "--name-only", `refs/heads/${INTEGRATION}`], repo.root)).split("\n");
      expect(files).toContain(MATH_FILE);
      expect(files).not.toContain(CI_FILE);
    }, NO_DELAYS);

    // The developer commits, then leaves a merge pending: the commit is undone all the same.
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const merging: FakeRun["git"] = [
        ["branch", "side"],
        ["commit", "--allow-empty", "--no-verify", "-m", STRAY],
        ["switch", "side"],
        ["commit", "--allow-empty", "--no-verify", "-m", "chore: side"],
        ["switch", STORY_BRANCH],
        ["merge", "--no-commit", "--no-ff", "side"],
      ];
      const paused = await stepWith(repo, "run", [{ ...USAGE_LIMIT, git: merging }]);
      expect(paused.code, paused.output).toBe(1);
      expect(paused.output).toContain("USAGE_LIMIT");
      expect(await tipOf(repo.root, STORY_BRANCH)).toBe(paused.before);
    }, NO_DELAYS);
  });

  it("REQ-078/S-3/AC-1 undoes the commit of a developer whose engine fails at every try", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const failed = await stepWith(repo, "run", [{ ...CRASH, write: CI, commit: STRAY }]);
      expect(failed.code, failed.output).toBe(1);
      expect(failed.output).toContain("ENGINE_FAILED");
      await expectNoCommit(repo, failed.before, CI_FILE);
    }, NO_DELAYS);
  });

  it("REQ-078/S-3/AC-1 tags the tip that a paused developer took off the story branch, and records no pause", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const moved = await stepWith(repo, "run", [{ ...USAGE_LIMIT, git: [["reset", "--hard", "HEAD~1"]] }]);
      await expectMoved(repo, moved);
      const tag = `backup/REQ-010-S-1-${moved.before.slice(0, 7)}`;
      expect(moved.output).toContain(tag);
      expect(await git(["rev-parse", `refs/tags/${tag}^{commit}`], repo.root)).toBe(moved.before);
      expect(await ofStep(repo.root, "paused")).toEqual([]);
    }, NO_DELAYS);

    // The name of the tag is already taken by another commit.
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const taken = `backup/REQ-010-S-1-${(await tipOf(repo.root, STORY_BRANCH)).slice(0, 7)}`;
      const moved = await stepWith(repo, "run", [{ ...USAGE_LIMIT, git: [["tag", taken, "HEAD~1"], ["reset", "--hard", "HEAD~1"]] }]);
      await expectTipKept(repo, moved);
    }, NO_DELAYS);

    // The git configuration of the user signs every tag.
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await git(["config", "tag.gpgSign", "true"], repo.root);
      const moved = await stepWith(repo, "run", [{ ...USAGE_LIMIT, git: [["reset", "--hard", "HEAD~1"]] }]);
      await expectTipKept(repo, moved);
    }, NO_DELAYS);
  });
});

describe("REQ-078/S-3 the red is made on the story branch, from judged changes only", () => {
  it("REQ-078/S-3/AC-2 stops a test author that switches branch", async () => {
    await withStoryRepo(async (repo) => {
      await started(repo);
      const red = await stepWith(repo, "red", [{ git: EVIL_BRANCH, write: { [RED_TEST_FILE]: RED_TEST } }]);
      await expectMoved(repo, red);
      expect(await ofStep(repo.root, "red")).toEqual([]);
      expect([await tipOf(repo.root, EVIL), await tipOf(repo.root, STORY_BRANCH)]).toEqual([red.before, red.before]);
    });
  });

  it("REQ-078/S-3/AC-2 judges the commit of the test author as its change, and keeps it out of the red", async () => {
    await withStoryRepo(async (repo) => {
      await started(repo);
      const good = { [RED_TEST_FILE]: RED_TEST };
      const red = await stepWith(repo, "red", [{ write: CI, commit: STRAY, after: good }, { write: good }]);
      expect(red.code, red.output).toBe(0);
      const refused = await ofStep(repo.root, "red_refused");
      expect(refused).toMatchObject([{ attempt: 1 }]);
      expect(JSON.stringify(refused[0]?.["problems"])).toContain("RED_TOUCHED_CODE");
      expect(await ofStep(repo.root, "red")).toHaveLength(1);
      await expectNoCommit(repo, await commitWithSubject(repo.root, STORY_BRANCH, `test(${TARGET}): red`), CI_FILE);
    });

    // The commit is on a side branch whose merge is left pending: HEAD did not move, and the red must not take it as a parent.
    await withStoryRepo(async (repo) => {
      await started(repo);
      const blob = await git(["rev-parse", "HEAD:package.json"], repo.root);
      const merging: FakeRun["git"] = [
        ["switch", "-c", "side"],
        ["update-index", "--add", "--cacheinfo", `100644,${blob},${CI_FILE}`],
        ["commit", "--no-verify", "-m", STRAY],
        ["reset", "--hard"],
        ["switch", STORY_BRANCH],
        ["merge", "--no-commit", "--no-ff", "-s", "ours", "side"],
      ];
      const good = { [RED_TEST_FILE]: RED_TEST };
      const red = await stepWith(repo, "red", [{ git: merging, write: good }, { write: good }]);
      expect([0, 1], red.output).toContain(red.code);
      expect((await subjects("refs/heads/side", repo.root))[0]).toBe(STRAY);
      expect(await subjects(`refs/heads/${STORY_BRANCH}`, repo.root)).not.toContain(STRAY);
      await expectNotHeld(repo, CI_FILE);
    });
  });

  it("REQ-078/S-3/AC-2 stops a test author that switches branch in its correction after the lint", async () => {
    await withStoryRepo(async (repo) => {
      await started(repo);
      const red = await stepWith(repo, "red", [
        { write: { [RED_TEST_FILE]: `${RED_TEST}const unused = 1;\n` } },
        { git: EVIL_BRANCH, write: { [RED_TEST_FILE]: RED_TEST } },
      ]);
      await expectMoved(repo, red);
      expect(red.prompts).toHaveLength(2);
      expect(await ofStep(repo.root, "red")).toEqual([]);
      expect([await tipOf(repo.root, EVIL), await tipOf(repo.root, STORY_BRANCH)]).toEqual([red.before, red.before]);
    }, { "eslint.config.js": 'import tseslint from "typescript-eslint";\nexport default tseslint.config(...tseslint.configs.recommended);\n' });
  });
});

describe("REQ-078/S-3 an arbitration keeps no commit of its author", () => {
  it("REQ-078/S-3/AC-3 refuses a rejection that comes with a commit, and undoes the commit", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await disputed(repo);
      const rejected = { [RULING_FILE]: ruling("rejected") };
      const result = await stepWith(repo, "arbitrate", [{ write: CI, commit: STRAY, after: rejected }, { write: rejected }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[0]).not.toContain("ci.yml");
      expect(result.prompts[1]).toContain("ci.yml");
      expect(await ofStep(repo.root, "ruling")).toMatchObject([{ n: 1, verdict: "rejected" }]);
      await expectNoCommit(repo, result.before, CI_FILE);
    });
  });

  it("REQ-078/S-3/AC-3 stops an author that switches branch before it accepts the dispute", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await disputed(repo);
      const result = await stepWith(repo, "arbitrate", [{ git: EVIL_BRANCH, force: true, write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted") } }]);
      await expectMoved(repo, result);
      expect(await ofStep(repo.root, "ruling")).toEqual([]);
      expect([await tipOf(repo.root, EVIL), await tipOf(repo.root, STORY_BRANCH)]).toEqual([result.before, result.before]);
    });
  });
});

describe("REQ-078/S-3 a reviewer that commits or switches is caught", () => {
  it("REQ-078/S-3/AC-4 undoes the commit of a paused reviewer", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const extra = "packages/kernel/src/extra.ts";
      const result = await stepWith(repo, "review", [{ ...USAGE_LIMIT, write: { [extra]: "export const extra = 1;\n" }, commit: STRAY }]);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("USAGE_LIMIT");
      await expectNoCommit(repo, result.before, extra);
    }, REVIEW_NO_DELAYS);
  });

  it("REQ-078/S-3/AC-4 stops a reviewer that switches branch and fails", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const result = await stepWith(repo, "review", [{ ...CRASH, git: EVIL_BRANCH }]);
      await expectMoved(repo, result);
      expect(await tipOf(repo.root, STORY_BRANCH)).toBe(result.before);
    }, REVIEW_NO_DELAYS);
  });
});

describe("REQ-078/S-3 no test author runs on tests that no record holds", () => {
  /** Deletes the test of the other story by hand, under the subject of a dispute commit, then runs the story. */
  async function expectTampering(repo: StoryRepo, worktree: string, runs: readonly FakeRun[]): Promise<void> {
    await git(["rm", "-q", "-f", "--", OTHER_TEST_FILE], worktree);
    await git(["commit", "-q", "--no-verify", "-m", `test(${TARGET}): dispute 2`], worktree);
    const result = await stepWith(repo, "run", runs);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain(`TEST_DELETED ${OTHER_TEST_FILE}`);
    const defects = await ofStep(repo.root, "defect");
    expect(defects, result.output).toMatchObject([{ kind: "test_tampering" }]);
    expect(JSON.stringify(defects[0]?.["problems"])).toContain(OTHER_TEST_FILE);
    expect(result.prompts).toEqual([]);
    for (const step of ["ruling", "review_red"]) expect(await ofStep(repo.root, step), step).toEqual([]);
  }

  it("REQ-078/S-3/AC-5 stops an arbitration before its author when a commit deleted a test", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await disputed(repo);
      await expectTampering(repo, worktree, [{ write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted") } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
    }, { [OTHER_TEST_FILE]: OTHER_TEST });
  });

  it("REQ-078/S-3/AC-5 stops a fix round before its author when a commit deleted a test", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      await expectTampering(repo, worktree, [{ write: { [RED_TEST_FILE]: WITH_WHOLE } }, { exit: 1 }]);
    }, { ...REVIEW_NO_DELAYS, [OTHER_TEST_FILE]: OTHER_TEST });
  });
});
