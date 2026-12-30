import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ofStep } from "../../support/adopt-state.ts";
import { INTEGRATION, moveIntegration, RESTART_ARGS, RESTART_REASON } from "../../support/integration-commit.ts";
import { duringListLockWait } from "../../support/list-lock.ts";
import {
  ACTOR_MISSING,
  appendLine,
  fakeClaude,
  fx,
  git,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  redDone,
  stateFiles,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

const OVERRIDES = ".factory/state/overrides.jsonl";
const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const RECORDS = [STEPS, OVERRIDES, GATES];
const STORY_BRANCH = "fx/REQ-010/S-1";
const PROJECT = ".factory/project.yaml";

async function text(root: string, file: string): Promise<string> {
  return readFile(join(root, file), "utf8").catch(() => "");
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

async function branchTip(root: string): Promise<string | undefined> {
  const result = await run("git", ["rev-parse", "-q", "--verify", `refs/heads/${STORY_BRANCH}`], root);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

function worktreeOf(repo: StoryRepo): string {
  return join(repo.worktrees, "REQ-010-S-1");
}

interface Snapshot {
  readonly tags: string;
  readonly branch: string | undefined;
  readonly worktree: boolean;
  readonly records: readonly string[];
}

async function snapshot(repo: StoryRepo): Promise<Snapshot> {
  return {
    tags: await git(["tag", "--list", "backup/*"], repo.root),
    branch: await branchTip(repo.root),
    worktree: await exists(worktreeOf(repo)),
    records: await Promise.all(RECORDS.map((file) => text(repo.root, file))),
  };
}

/** Runs a refused restart and checks it changed nothing. */
async function refused(repo: StoryRepo, args: readonly string[] = RESTART_ARGS): Promise<{ code: number; output: string; stderr: string }> {
  const before = await snapshot(repo);
  const result = await fx(args, repo.root);
  const after = await snapshot(repo);
  expect(after.tags).toBe("");
  expect(after).toEqual(before);
  return { code: result.code, output: result.stdout + result.stderr, stderr: result.stderr };
}

describe("REQ-034/S-2 fx story restart", () => {
  it("REQ-034/S-2/AC-3 puts the old work aside in a backup tag and appends exactly three records", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const oldTip = await git(["rev-parse", STORY_BRANCH], repo.root);
      const integrationTip = await moveIntegration(repo.root);
      const testsBefore = await git(["ls-tree", "-r", INTEGRATION, "--", "packages/kernel/test"], repo.root);
      const before = await Promise.all(RECORDS.map((file) => text(repo.root, file)));

      const result = await fx(RESTART_ARGS, repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`restarted ${TARGET}`);

      const tag = `backup/REQ-010-S-1-${oldTip.slice(0, 7)}`;
      expect(await git(["rev-parse", tag], repo.root)).toBe(oldTip);
      expect(await git(["show", `${tag}:${RED_TEST_FILE}`], repo.root)).toBe(RED_TEST.trimEnd());
      expect(await branchTip(repo.root)).toBeUndefined();
      expect(await exists(worktreeOf(repo))).toBe(false);
      expect(await git(["worktree", "list", "--porcelain"], repo.root)).not.toContain(worktreeOf(repo));
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(integrationTip);
      expect(await git(["ls-tree", "-r", INTEGRATION, "--", "packages/kernel/test"], repo.root)).toBe(testsBefore);

      const after = await Promise.all(RECORDS.map((file) => text(repo.root, file)));
      const added = after.map((all, index) => {
        const old = before[index] ?? "";
        expect(all.startsWith(old), RECORDS[index]).toBe(true);
        const lines = all.slice(old.length).split("\n").filter((row) => row !== "");
        expect(lines, RECORDS[index]).toHaveLength(1);
        return JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
      });
      const [step, override, gate] = added;
      expect(step).toMatchObject({ target: TARGET, step: "restarted", reason: RESTART_REASON, cause: "kernel", from: oldTip, integration: integrationTip, backup: tag });
      expect(override).toMatchObject({ target: TARGET, stage: "build", cause: "kernel", previous_result: "fail", reason: RESTART_REASON });
      expect(gate).toMatchObject({ target: TARGET, stage: "build", result: "fail", overridden: true, fingerprints: {} });

      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(`${TARGET}: next step start`);
      expect(status.stdout).not.toContain("open defect");
    });
  });

  it("REQ-034/S-2/AC-3 a story with an open stuck defect has none after the restart", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await moveIntegration(repo.root);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("open defect");

      const result = await fx(RESTART_ARGS, repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(`${TARGET}: next step start`);
      expect(status.stdout).not.toContain("open defect");
    });
  });
});

const CAPPED = { [PROJECT]: `${PROJECT_FILES[PROJECT] ?? ""}cost_caps:\n  story: 3\n` };

function runRecord(cost: number): Record<string, unknown> {
  return {
    run_id: "run-20261207T100000000Z-0001",
    at: new Date().toISOString(),
    level: "L0",
    target: TARGET,
    step: "green",
    agent: "developer",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    requested_model: null,
    effort: null,
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
    duration_ms: 1000,
    turns: 1,
    cost_reported: null,
    cost_computed: cost,
    status: "success",
    raw_ref: ".factory/state/raw/run-20261207T100000000Z-0001.jsonl",
  };
}

describe("REQ-034/S-2 a refused fx story restart", () => {
  it("REQ-034/S-2/AC-5 refuses uncommitted work, a second checkout and a reached cap after the integration moved", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await moveIntegration(repo.root);

      await writeFile(join(worktree, MATH_FILE), MATH_GOOD);
      const uncommitted = await refused(repo);
      expect(uncommitted.code, uncommitted.output).toBe(1);
      expect(uncommitted.output).toContain("STORY_UNCOMMITTED");
      expect(uncommitted.output).toContain(MATH_FILE);
      await rm(join(worktree, MATH_FILE));

      const second = join(repo.root, "..", "second");
      await git(["worktree", "add", "--force", "-q", second, STORY_BRANCH], repo.root);
      const checkedOut = await refused(repo);
      expect(checkedOut.code, checkedOut.output).toBe(1);
      expect(checkedOut.output).toContain("STORY_CHECKED_OUT");
      await git(["worktree", "remove", "--force", second], repo.root);

      await appendLine(repo.root, RUNS, runRecord(3));
      const capped = await refused(repo);
      expect(capped.code, capped.output).toBe(1);
      expect(capped.output).toContain("COST_CAP_REACHED");
    }, CAPPED);
  });

  it("REQ-034/S-2/AC-5 refuses a restart that changes nothing, a short reason and a missing reason", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);

      const nothing = await refused(repo);
      expect(nothing.code, nothing.output).toBe(1);
      expect(nothing.output).toContain("RESTART_NOTHING");

      const short = await refused(repo, ["story", "restart", TARGET, "--reason", "too short", "--cause", "kernel"]);
      expect(short.code, short.output).toBe(1);
      const reasonAt = short.output.indexOf("OVERRIDE_REASON");
      expect(reasonAt).toBeGreaterThanOrEqual(0);
      expect(short.output.indexOf("RESTART_NOTHING")).toBeGreaterThan(reasonAt);

      const missing = await refused(repo, ["story", "restart", TARGET, "--cause", "kernel"]);
      expect(missing.code, missing.output).toBe(2);
      expect(missing.stderr).toMatch(/restart.*--reason/);
    });
  });

  it("REQ-034/S-2/AC-5 refuses a landed story", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const landed = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(landed.code, landed.stdout + landed.stderr).toBe(0);

      const result = await refused(repo);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("STORY_LANDED");
    });
  });
});

/** Runs a restart without an actor and checks that it is refused and changed nothing. */
async function refusedWithoutActor(repo: StoryRepo, args: readonly string[]): Promise<void> {
  const before = { ...(await snapshot(repo)), state: await stateFiles(repo.root), worktrees: await git(["worktree", "list", "--porcelain"], repo.root) };
  expect(before.branch).toBeDefined();
  expect(before.worktree).toBe(true);
  const result = await fx(args, repo.root, { FX_ACTOR: "" });
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(result.stdout.split("\n")).toContain(`${ACTOR_MISSING.code} ${ACTOR_MISSING.message}`);
  const after = { ...(await snapshot(repo)), state: await stateFiles(repo.root), worktrees: await git(["worktree", "list", "--porcelain"], repo.root) };
  expect(after).toEqual(before);
}

describe("REQ-056/S-3 fx story restart names its actor", () => {
  const args = ["story", "restart", TARGET, "--reason", RESTART_REASON, "--cause", "spec"];

  it("REQ-056/S-3/AC-5 is refused without an actor, then records the declared one", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await moveIntegration(repo.root);
      await refusedWithoutActor(repo, args);

      const result = await fx(args, repo.root, { FX_ACTOR: "orchestrator" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect((await jsonLines(repo.root, OVERRIDES)).at(-1)).toMatchObject({ target: TARGET, cause: "spec", reason: RESTART_REASON, actor: "orchestrator" });
    });
  });

  it("REQ-056/S-3/AC-5 finishing an interrupted restart needs an actor too, and writes no record", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const from = await git(["rev-parse", STORY_BRANCH], repo.root);
      const integration = await moveIntegration(repo.root);
      const backup = `backup/REQ-010-S-1-${from.slice(0, 7)}`;
      await git(["tag", backup, from], repo.root);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "restarted", reason: RESTART_REASON, cause: "spec", from, integration, backup });
      await refusedWithoutActor(repo, args);

      const records = await Promise.all(RECORDS.map((file) => text(repo.root, file)));
      const result = await fx(args, repo.root, { FX_ACTOR: "orchestrator" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await branchTip(repo.root)).toBeUndefined();
      expect(await Promise.all(RECORDS.map((file) => text(repo.root, file)))).toEqual(records);
    });
  });
});

interface Detached {
  /** The tip of the story branch, and its backup tag. */
  readonly tip: string;
  readonly tag: string;
  /** The commit that only the worktree's `HEAD` holds, and its backup tag. */
  readonly head: string;
  readonly headTag: string;
}

/** A story with its red recorded and an open `branch_moved` defect, whose worktree holds a commit on no branch. */
async function detachedStory(repo: StoryRepo): Promise<Detached> {
  const worktree = await redDone(repo);
  const tip = await git(["rev-parse", STORY_BRANCH], repo.root);
  await git(["checkout", "-q", "--detach"], worktree);
  await mkdir(join(worktree, "docs"), { recursive: true });
  await writeFile(join(worktree, "docs", "h.md"), "Made on no branch.\n");
  await git(["add", "--", "docs/h.md"], worktree);
  await git(["commit", "-q", "-m", "docs: on no branch"], worktree);
  const head = await git(["rev-parse", "HEAD"], worktree);
  const problem = { path: "docs/h.md", line: 1, code: "STORY_BRANCH_MOVED", message: `commit ${head.slice(0, 7)} changes docs/h.md` };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "branch_moved", problems: [problem] });
  return { tip, tag: `backup/REQ-010-S-1-${tip.slice(0, 7)}`, head, headTag: `backup/REQ-010-S-1-${head.slice(0, 7)}-head` };
}

/** Checks that both tips are tagged and that the worktree and the branch are gone. */
async function expectBothKept(repo: StoryRepo, { tip, tag, head, headTag }: Detached): Promise<void> {
  expect((await git(["tag", "--list", "backup/*"], repo.root)).split("\n").sort()).toEqual([tag, headTag].sort());
  expect(await git(["rev-parse", tag], repo.root)).toBe(tip);
  expect(await git(["rev-parse", headTag], repo.root)).toBe(head);
  expect(await branchTip(repo.root)).toBeUndefined();
  expect(await exists(worktreeOf(repo))).toBe(false);
}

describe("REQ-078/S-1 fx story restart keeps a commit made on no branch", () => {
  it("REQ-078/S-1/AC-6 tags the commit of a detached HEAD and names both tags", async () => {
    await withStoryRepo(async (repo) => {
      const story = await detachedStory(repo);
      const result = await fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const first = result.stdout.indexOf(story.tag);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(result.stdout.indexOf(story.headTag)).toBeGreaterThan(first);
      await expectBothKept(repo, story);
    });
    await withStoryRepo(async (repo) => {
      const story = await detachedStory(repo);
      const result = await fx(["--json", ...RESTART_ARGS], repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ tag: story.tag, head_tag: story.headTag });
      await expectBothKept(repo, story);
    });
    // The worktree folder is gone, but git still lists the worktree and its detached HEAD.
    await withStoryRepo(async (repo) => {
      const story = await detachedStory(repo);
      await rm(worktreeOf(repo), { recursive: true });
      expect(await git(["worktree", "list", "--porcelain"], repo.root)).toContain(`HEAD ${story.head}\ndetached`);
      const result = await fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(story.headTag);
      await expectBothKept(repo, story);
    });
  });

  it("REQ-078/S-1/AC-6 refuses to restart when the second tag names another commit, and loses nothing", async () => {
    await withStoryRepo(async (repo) => {
      const { tip, head, headTag } = await detachedStory(repo);
      await git(["tag", headTag, tip], repo.root);
      const result = await fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("RESTART_GIT_FAILED");
      expect(await git(["rev-parse", headTag], repo.root)).toBe(tip);
      expect(await git(["rev-parse", "HEAD"], worktreeOf(repo))).toBe(head);
      expect(await branchTip(repo.root)).toBe(tip);
      expect(await ofStep(repo.root, "restarted")).toEqual([]);
    });
  });

  it("REQ-078/S-1/AC-6 tags the commit of a detached HEAD when it finishes a cut restart", async () => {
    await withStoryRepo(async (repo) => {
      const story = await detachedStory(repo);
      const integration = await git(["rev-parse", INTEGRATION], repo.root);
      await git(["tag", story.tag, story.tip], repo.root);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "restarted", reason: RESTART_REASON, cause: "kernel", from: story.tip, integration, backup: story.tag });
      const result = await fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(story.headTag);
      await expectBothKept(repo, story);
      expect(await ofStep(repo.root, "restarted")).toHaveLength(1);
    });
  });
});

describe("REQ-083/S-3 fx story restart loses nothing made while it waits for the lock of the list of worktrees", () => {
  const commit = async (worktree: string): Promise<void> => {
    await git(["commit", "-q", "--allow-empty", "-m", "docs: made meanwhile"], worktree);
  };
  const cases: Readonly<Record<string, { readonly detached?: boolean; readonly make: (worktree: string) => Promise<void> }>> = {
    "an uncommitted file": { make: (worktree) => writeFile(join(worktree, "notes.txt"), "mine\n") },
    "a commit on the story branch": { make: commit },
    "a commit on a detached HEAD": { make: async (worktree) => { await git(["checkout", "-q", "--detach"], worktree); await commit(worktree); } },
    "a second commit on a detached HEAD": { detached: true, make: commit },
  };

  for (const [what, { detached, make }] of Object.entries(cases)) {
    it(`REQ-083/S-3/AC-3 keeps ${what} and removes neither the worktree nor the branch`, async () => {
      await withStoryRepo(async (repo) => {
        const worktree = detached === true ? (await detachedStory(repo), worktreeOf(repo)) : await redDone(repo);
        if (detached !== true) await moveIntegration(repo.root);
        const tip = await git(["rev-parse", STORY_BRANCH], repo.root);
        let after = { head: "", tip: "", status: "" };
        const read = async (): Promise<typeof after> => ({
          head: await git(["rev-parse", "HEAD"], worktree),
          tip: await git(["rev-parse", STORY_BRANCH], repo.root),
          status: await git(["status", "--porcelain", "--untracked-files=all"], worktree),
        });

        const result = await duringListLockWait(repo.root, () => fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" }), async () => {
          await make(worktree);
          after = await read();
        });
        expect(result.code, result.stdout + result.stderr).toBe(1);
        expect(result.stdout + result.stderr).toContain("RESTART_GIT_FAILED");
        expect(await exists(worktree)).toBe(true);
        expect(await read()).toEqual(after);
        expect(await git(["rev-parse", `backup/REQ-010-S-1-${tip.slice(0, 7)}`], repo.root)).toBe(tip);
      });
    });
  }
});

describe("REQ-083/S-3 fx story restart removes nothing when git cannot tell what the worktree holds", () => {
  it("REQ-083/S-3/AC-3 a git status that fails stops the restart, at its first look and under the lock", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await moveIntegration(repo.root);
      const index = await git(["rev-parse", "--path-format=absolute", "--git-path", "index"], worktree);
      const sound = await readFile(index);
      const spoil = (): Promise<void> => writeFile(index, "no index");

      await spoil();
      const first = await refused(repo);
      expect(first.code, first.output).toBe(1);
      expect(first.output).toContain("RESTART_GIT_FAILED git status failed");

      await writeFile(index, sound);
      const second = await duringListLockWait(repo.root, () => fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" }), spoil);
      expect(second.code, second.stdout + second.stderr).toBe(1);
      expect(second.stdout + second.stderr).toContain("RESTART_GIT_FAILED git status failed");
      expect(await exists(worktree)).toBe(true);
      expect(await branchTip(repo.root)).toBeDefined();
    });
  });
});
