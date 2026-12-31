import { access, appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { restartStory } from "../../../src/loop/restart.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { takeLockIn } from "../../../src/state/held-lock.ts";
import { ofStep } from "../../support/adopt-state.ts";
import { INTEGRATION, moveIntegration, RESTART_ARGS, RESTART_REASON } from "../../support/integration-commit.ts";
import { duringListLockWait, watchListLock } from "../../support/list-lock.ts";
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
const STORY = ".factory/requests/REQ-010/stories/S-1.md";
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

/** Runs the restart while the lock of the list of worktrees is held, and `meanwhile` before the lock is freed. */
async function restartDuringLockWait(repo: StoryRepo, meanwhile: () => Promise<unknown>, env: Readonly<Record<string, string>> = {}): Promise<{ code: number; output: string }> {
  const result = await duringListLockWait(repo.root, () => fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user", ...env }), meanwhile);
  return { code: result.code, output: result.stdout + result.stderr };
}

/**
 * Makes a commit in the story worktree while the restart waits for the lock; checks that the restart goes through and
 * that the backup tag of that commit holds it, and that the restart frees the lock once, after the removal of the
 * worktree: no other taker comes between what it judges and what it removes. `suffix` ends the tag of a commit made on no branch.
 */
async function expectLateCommitKept(repo: StoryRepo, suffix: "" | "-head" = ""): Promise<void> {
  const worktree = worktreeOf(repo);
  let made = "";
  const watch = await watchListLock(join(repo.root, "..", "watch"), worktree);
  const meanwhile = async (): Promise<void> => {
    await git(["commit", "-q", "--allow-empty", "-m", "docs: made meanwhile"], worktree);
    made = await git(["rev-parse", "HEAD"], worktree);
  };
  const result = await restartDuringLockWait(repo, meanwhile, watch.env);
  expect(result.code, result.output).toBe(0);
  expect(await watch.freed()).toEqual(["gone"]);
  expect(await git(["rev-parse", `backup/REQ-010-S-1-${made.slice(0, 7)}${suffix}`], repo.root)).toBe(made);
  expect(await branchTip(repo.root)).toBeUndefined();
  expect(await exists(worktree)).toBe(false);
  expect(await ofStep(repo.root, "restarted")).toHaveLength(1);
}

describe("REQ-034/S-2 fx story restart judges what is there once it holds the lock of the list of worktrees", () => {
  it("REQ-034/S-2/AC-3 keeps in its backup tag a commit made while it waits for the lock", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await moveIntegration(repo.root);
      await expectLateCommitKept(repo);
    });
  });

  it("REQ-078/S-1/AC-4 an open branch_moved defect: a commit made while it waits is kept and the story restarts", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "branch_moved", problems: [] });
      await expectLateCommitKept(repo);
    });
  });

  it("REQ-049/S-5/AC-3 a story text changed since its red: a commit made while it waits is kept and the story restarts", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendFile(join(repo.root, STORY), "\nOne more sentence of behaviour.\n");
      await expectLateCommitKept(repo);
    });
  });

  it("REQ-078/S-1/AC-6 tags a commit of a detached HEAD made while it waits for the lock", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await moveIntegration(repo.root);
      await git(["checkout", "-q", "--detach"], worktree);
      await expectLateCommitKept(repo, "-head");
    });
    await withStoryRepo(async (repo) => {
      await detachedStory(repo);
      await expectLateCommitKept(repo, "-head");
    });
  });

  it("REQ-034/S-2/AC-5 a file written while it waits for the lock stops it, and no record is appended", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await moveIntegration(repo.root);
      const before = await snapshot(repo);

      const result = await restartDuringLockWait(repo, () => writeFile(join(worktree, "notes.txt"), "mine\n"));
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("STORY_UNCOMMITTED");
      expect(result.output).toContain("notes.txt");
      expect(await snapshot(repo)).toEqual(before);
      expect(await readFile(join(worktree, "notes.txt"), "utf8")).toBe("mine\n");
    });
  });

  it("REQ-034/S-2/AC-5 a git status that fails stops it, and no record is appended", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await moveIntegration(repo.root);
      const index = await git(["rev-parse", "--path-format=absolute", "--git-path", "index"], worktree);
      const before = await snapshot(repo);

      const result = await restartDuringLockWait(repo, () => writeFile(index, "no index"));
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("RESTART_GIT_FAILED git status failed");
      expect(await snapshot(repo)).toEqual(before);
    });
  });

  it("REQ-034/S-2/AC-5 a lock of the list that stays held fails the restart, which changes nothing and says why", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await moveIntegration(repo.root);
      const before = await snapshot(repo);
      const story = await openStory(repo.root, TARGET);
      if (Array.isArray(story)) throw new Error(story.map((item) => item.message).join("\n"));
      const held = await takeLockIn(join(repo.root, ".git", "fx-locks"), "worktrees", 1000);
      expect(held).toBeDefined();
      try {
        const outcome = await restartStory(story, RESTART_REASON, "kernel", () => new Date().toISOString(), "user", 200);
        expect(outcome).toMatchObject({ ok: false, problems: [{ code: "RESTART_GIT_FAILED", message: "the lock of the list of worktrees is still held" }] });
      } finally {
        held?.release();
      }
      expect(await snapshot(repo)).toEqual(before);
    });
  });
});
