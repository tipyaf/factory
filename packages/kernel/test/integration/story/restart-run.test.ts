import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../../src/measure/record.ts";
import { checkCostCaps } from "../../../src/measure/caps.ts";
import { dropSteps, ofStep } from "../../support/adopt-state.ts";
import { INTEGRATION, moveIntegration, OTHER_TEST_FILE, RESTART_ARGS, RESTART_WAYS } from "../../support/integration-commit.ts";
import {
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
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";
import { expectTestsRecord, testFilesAt } from "../../support/tests-record.ts";

const OVERRIDES = ".factory/state/overrides.jsonl";
const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const CORRECTIONS = ".factory/state/corrections.jsonl";
const RECORDS = [STEPS, OVERRIDES, GATES];
const STORY_BRANCH = "fx/REQ-010/S-1";
const PROJECT = ".factory/project.yaml";

async function text(root: string, file: string): Promise<string> {
  return readFile(join(root, file), "utf8").catch(() => "");
}

interface Restarted {
  readonly oldTip: string;
  readonly integrationTip: string;
  readonly tag: string;
}

/** The state after AC-3: red committed, the integration branch moved, then the story restarted; `before` runs ahead of the restart. */
async function restarted(repo: StoryRepo, before: () => Promise<void> = async () => {}): Promise<Restarted> {
  await redDone(repo);
  const oldTip = await git(["rev-parse", STORY_BRANCH], repo.root);
  const integrationTip = await moveIntegration(repo.root);
  await before();
  const result = await fx(RESTART_ARGS, repo.root);
  if (result.code !== 0) throw new Error(`restart failed: ${result.stdout}${result.stderr}`);
  return { oldTip, integrationTip, tag: `backup/REQ-010-S-1-${oldTip.slice(0, 7)}` };
}

/** Runs the story with a fake test author then a fake developer, and checks it landed. */
async function runToLanding(repo: StoryRepo): Promise<string> {
  const fake = await fakeClaude(join(repo.root, "..", "fake-again"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
  const result = await fx(["story", "run", TARGET], repo.root, fake.env);
  const output = result.stdout + result.stderr;
  expect(result.code, output).toBe(0);
  const mine = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET).map((row) => row["step"]);
  expect(mine.at(-1)).toBe("landed");
  return output;
}

describe("REQ-034/S-2 a restarted story runs again", () => {
  it("REQ-034/S-2/AC-4 starts from the integration tip, writes a new red over every test file and lands", async () => {
    await withStoryRepo(async (repo) => {
      const { integrationTip } = await restarted(repo);
      const output = await runToLanding(repo);
      for (const code of ["TEST_CHANGED", "TEST_ADDED", "TEST_DELETED"]) expect(output).not.toContain(code);

      const mine = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET);
      const restartAt = mine.map((row) => row["step"]).lastIndexOf("restarted");
      expect(restartAt).toBeGreaterThanOrEqual(0);
      const after = mine.slice(restartAt + 1);
      expect(after.map((row) => row["step"]).slice(0, 3)).toEqual(["started", "committing", "red"]);

      const log = (await git(["log", "--format=%H %s", INTEGRATION], repo.root)).split("\n");
      const red = log.find((row) => row.endsWith(` test(${TARGET}): red`))?.split(" ")[0] ?? "";
      expect(red).not.toBe("");
      expect(Object.keys(await testFilesAt(repo.root, red))).toContain(OTHER_TEST_FILE);
      await expectTestsRecord(repo.root, after[2], red);
      expect((await run("git", ["merge-base", "--is-ancestor", integrationTip, red], repo.root)).code).toBe(0);
    });
  });

  it("REQ-034/S-2/AC-7 a restart stopped after its records is run again, finishes and the story lands", async () => {
    await withStoryRepo(async (repo) => {
      const { oldTip, tag } = await restarted(repo);
      await git(["branch", STORY_BRANCH, await git(["rev-parse", tag], repo.root)], repo.root);
      const before = await Promise.all(RECORDS.map((file) => text(repo.root, file)));

      const again = await fx(RESTART_ARGS, repo.root);
      expect(again.code, again.stdout + again.stderr).toBe(0);
      expect(again.stdout).toContain(`restarted ${TARGET}: ${tag} (finished)`);
      expect((await run("git", ["rev-parse", "-q", "--verify", `refs/heads/${STORY_BRANCH}`], repo.root)).code).not.toBe(0);
      expect(await git(["rev-parse", tag], repo.root)).toBe(oldTip);
      expect(await Promise.all(RECORDS.map((file) => text(repo.root, file)))).toEqual(before);

      await runToLanding(repo);
    });
  });

  it("REQ-034/S-2/AC-7 a restart whose append fails writes no record, and its re-run writes the three records once", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const oldTip = await git(["rev-parse", STORY_BRANCH], repo.root);
      await moveIntegration(repo.root);
      const tag = `backup/REQ-010-S-1-${oldTip.slice(0, 7)}`;
      const overrides = join(repo.root, OVERRIDES);
      await writeFile(overrides, await text(repo.root, OVERRIDES));
      const before = await Promise.all(RECORDS.map((file) => text(repo.root, file)));

      await chmod(overrides, 0o444);
      try {
        const first = await fx(RESTART_ARGS, repo.root);
        expect(first.code, first.stdout + first.stderr).toBe(1);
        expect(first.stdout + first.stderr).toContain("RESTART_GIT_FAILED");
      } finally {
        await chmod(overrides, 0o644);
      }
      expect(await Promise.all(RECORDS.map((file) => text(repo.root, file)))).toEqual(before);
      expect(await git(["rev-parse", STORY_BRANCH], repo.root)).toBe(oldTip);

      const second = await fx(RESTART_ARGS, repo.root);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      expect(second.stdout).toContain(`restarted ${TARGET}: ${tag}`);
      expect(second.stdout).not.toContain("(finished)");
      const after = await Promise.all(RECORDS.map((file) => text(repo.root, file)));
      after.forEach((now, index) => {
        const old = before[index] ?? "";
        expect(now.startsWith(old)).toBe(true);
        expect(now.slice(old.length).split("\n").filter((row) => row !== "")).toHaveLength(1);
      });
      const override = (await jsonLines(repo.root, OVERRIDES)).filter((row) => row["target"] === TARGET && row["cause"] === "kernel");
      expect(override).toHaveLength(1);
    });
  });

  it("REQ-034/S-2/AC-7 a resumed restart whose backup tag was moved keeps a ref on the old story tip", async () => {
    await withStoryRepo(async (repo) => {
      const { oldTip, tag } = await restarted(repo);
      await git(["branch", STORY_BRANCH, oldTip], repo.root);
      await git(["tag", "-f", tag, INTEGRATION], repo.root);

      await fx(RESTART_ARGS, repo.root);
      const refs = await git(["for-each-ref", "--contains", oldTip, "--format=%(refname)"], repo.root);
      expect(refs).not.toBe("");
    });
  });
});

const CAPPED = { [PROJECT]: `${PROJECT_FILES[PROJECT] ?? ""}cost_caps:\n  story: 2\n` };

function runRecord(id: number, cost: number): Record<string, unknown> {
  const runId = `run-20261207T100000000Z-000${String(id)}`;
  return {
    run_id: runId,
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target: TARGET,
    step: "red",
    agent: "test-author",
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
    raw_ref: `.factory/state/raw/${runId}.jsonl`,
  };
}

function latestSpecs(gates: readonly Record<string, unknown>[]): Record<string, unknown> | undefined {
  return gates.findLast((row) => row["stage"] === "specs" && row["target"] === TARGET);
}

describe("REQ-034/S-2 what the live view does not hide", () => {
  it("REQ-034/S-2/AC-6 the cost cap, fx level check and the specs gate still count the whole story", async () => {
    await withStoryRepo(async (repo) => {
      let levelBefore = -1;
      let runsBefore = "";
      let correctionsBefore = "";
      let specsBefore: Record<string, unknown> | undefined;
      await restarted(repo, async () => {
        await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "test_tampering", problems: [] });
        await writeFile(join(repo.root, RUNS), [runRecord(1, 0.9), runRecord(2, 0.6)].map((row) => JSON.stringify(row) + "\n").join(""));
        levelBefore = (await fx(["level", "check"], repo.root)).code;
        runsBefore = await text(repo.root, RUNS);
        correctionsBefore = await text(repo.root, CORRECTIONS);
        specsBefore = latestSpecs(await jsonLines(repo.root, GATES));
      });
      expect(await text(repo.root, RUNS)).toBe(runsBefore);
      expect(await text(repo.root, CORRECTIONS)).toBe(correctionsBefore);
      expect(specsBefore).toBeDefined();
      expect(latestSpecs(await jsonLines(repo.root, GATES))).toEqual(specsBefore);

      await appendLine(repo.root, RUNS, runRecord(3, 0.2));
      const runs = (await jsonLines(repo.root, RUNS)) as unknown as RunRecord[];
      const check = checkCostCaps(runs, TARGET, { story: 2, request: null, problems: [] });
      expect(check.story).toBeCloseTo(1.7, 6);
      expect(check.reached).toBeNull();
      expect(checkCostCaps(runs, TARGET, { story: 1.5, request: null, problems: [] }).problem?.code).toBe("COST_CAP_REACHED");

      expect((await fx(["level", "check"], repo.root)).code).toBe(levelBefore);
      const override = (await jsonLines(repo.root, OVERRIDES)).findLast((row) => row["target"] === TARGET);
      expect(override).toMatchObject({ target: TARGET, cause: "kernel", level: "L0", stage: "build" });
      const tampering = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET && row["kind"] === "test_tampering");
      expect(tampering).toHaveLength(1);

      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).not.toContain("open defect");
    }, CAPPED);
  });
});

const PERSON_TEST = "packages/kernel/test/support/person.ts";
const PERSON_DOC = "docs/p.md";
const WORKTREE = "REQ-010-S-1";

/** Commits one new file in the story's worktree, as a person would; returns the commit. */
async function personCommits(worktree: string, message: string, file: string, content: string): Promise<string> {
  await mkdir(dirname(join(worktree, file)), { recursive: true });
  await writeFile(join(worktree, file), content);
  await git(["add", "--", file], worktree);
  await git(["commit", "-q", "-m", message], worktree);
  return git(["rev-parse", "HEAD"], worktree);
}

/** A story with its red recorded, then a person's commit under `test/`, which the path check of REQ-078/S-2 refuses before the developer runs. */
async function personTest(repo: StoryRepo): Promise<{ commit: string; env: Readonly<Record<string, string>>; prompts: () => Promise<string[]> }> {
  const commit = await personCommits(await redDone(repo), "test: by a person", PERSON_TEST, "export const person = 1;\n");
  const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
  return { commit, env: fake.env, prompts: () => fake.prompts() };
}

/** A story whose red has no record, then a person's commit outside `test/`: no run adopts the red. */
async function personDoc(repo: StoryRepo): Promise<{ commit: string; env: Readonly<Record<string, string>> }> {
  const worktree = await redDone(repo);
  await dropSteps(repo.root, ["red"]);
  const commit = await personCommits(worktree, "docs: by a person", PERSON_DOC, "A person's page.\n");
  const fake = await fakeClaude(join(repo.root, "..", "fake-none"), [{ exit: 1 }]);
  return { commit, env: fake.env };
}

/** Runs a command that must exit with 1; returns its output. */
async function stops(repo: StoryRepo, args: readonly string[], env: Readonly<Record<string, string>>): Promise<string> {
  const result = await fx(args, repo.root, env);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  return result.stdout + result.stderr;
}

async function backupTags(root: string): Promise<string[]> {
  return (await git(["tag", "--list", "backup/*"], root)).split("\n").filter((tag) => tag !== "");
}

async function storyBranchExists(root: string): Promise<boolean> {
  return (await run("git", ["rev-parse", "-q", "--verify", `refs/heads/${STORY_BRANCH}`], root)).code === 0;
}

/** Runs the restarted story to its landing with a new test author and a new developer, and checks that `file` did not land. */
async function landsWithout(repo: StoryRepo, file: string): Promise<void> {
  await runToLanding(repo);
  const calls = await jsonLines(join(repo.root, "..", "fake-again"), "claude-calls.jsonl");
  expect(calls.filter((call) => "prompt" in call)).toHaveLength(2);
  const landed = (await git(["ls-tree", "-r", "--name-only", INTEGRATION], repo.root)).split("\n");
  expect(landed).toContain(MATH_FILE);
  expect(landed).not.toContain(file);
}

const RUN = ["story", "run", TARGET] as const;

describe("REQ-078/S-1 a person restarts a blocked story", () => {
  it("REQ-078/S-1/AC-3 drops a person's commit under test/, once, after every refused attempt wrote nothing", async () => {
    await withStoryRepo(async (repo) => {
      const { commit, env, prompts } = await personTest(repo);
      const worktree = join(repo.worktrees, WORKTREE);
      const refused = (await stops(repo, RUN, env)).split("\n").find((row) => row.includes("STORY_BRANCH_MOVED"));
      expect(refused).toContain(`commit ${commit.slice(0, 7)} "test: by a person"`);
      expect(refused).toContain(PERSON_TEST);
      expect(await ofStep(repo.root, "defect")).toMatchObject([{ kind: "branch_moved" }]);
      expect(await stops(repo, RUN, env)).toContain("DEFECT_OPEN");
      expect(await prompts()).toEqual([]);
      expect(await ofStep(repo.root, "restarted")).toEqual([]);

      // No agent ran: the uncommitted source file is written by hand.
      await writeFile(join(worktree, MATH_FILE), MATH_GOOD);
      const args = ["story", "restart", TARGET, "--reason", "drop the commit of a person", "--cause", "test"];
      const records = await Promise.all(RECORDS.map((file) => text(repo.root, file)));
      const uncommitted = await stops(repo, args, {});
      expect(uncommitted).toContain("STORY_UNCOMMITTED");
      expect(uncommitted).toContain(MATH_FILE);
      expect(uncommitted).toContain("git reset --hard and git clean -fd in ");
      expect(uncommitted).toContain(worktree);
      await git(["reset", "--hard"], worktree);
      await git(["clean", "-fd"], worktree);
      expect(await stops(repo, args, { FX_AGENT_RUN: "1" })).toContain("ACTOR_AGENT_RUN");
      expect(await stops(repo, args, { FX_ACTOR: "" })).toContain("ACTOR_MISSING");
      expect(await Promise.all(RECORDS.map((file) => text(repo.root, file)))).toEqual(records);
      expect(await backupTags(repo.root)).toEqual([]);

      const integration = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(args, repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`restarted ${TARGET}`);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(integration);
      const tag = `backup/REQ-010-S-1-${commit.slice(0, 7)}`;
      expect(await git(["rev-parse", tag], repo.root)).toBe(commit);
      expect(await storyBranchExists(repo.root)).toBe(false);

      await landsWithout(repo, PERSON_TEST);
      expect(await ofStep(repo.root, "restarted")).toMatchObject([{ cause: "test", from: commit, backup: tag }]);
      const overrides = (await jsonLines(repo.root, OVERRIDES)).filter((row) => row["target"] === TARGET);
      expect(overrides).toMatchObject([{ actor: "user", cause: "test", problems: [{ code: "STORY_BRANCH_MOVED" }] }]);
      expect(await backupTags(repo.root)).toEqual([tag]);
    });
  });

  it("REQ-078/S-1/AC-4 drops a person's commit that the adoption refused, which a retry does not", async () => {
    await withStoryRepo(async (repo) => {
      const { commit, env } = await personDoc(repo);
      expect(await stops(repo, RUN, env)).toContain("STORY_BRANCH_MOVED");
      const retry = await fx(["story", "retry", TARGET, "--reason", "try the same run again", "--cause", "code"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      expect(await stops(repo, RUN, env)).toContain("STORY_BRANCH_MOVED");

      const result = await fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["show", `backup/REQ-010-S-1-${commit.slice(0, 7)}:${PERSON_DOC}`], repo.root)).toBe("A person's page.");
      expect(await storyBranchExists(repo.root)).toBe(false);

      expect(await ofStep(repo.root, "red")).toEqual([]);
      await landsWithout(repo, PERSON_DOC);
      expect(await ofStep(repo.root, "red")).toHaveLength(1);
    });
  });

  it("REQ-078/S-1/AC-5 names both ways for the two defects, and only the retry for a stuck one", async () => {
    for (const blocked of [personTest, personDoc]) {
      await withStoryRepo(async (repo) => {
        const { env } = await blocked(repo);
        const first = (await stops(repo, RUN, env)).split("\n").filter((row) => row.includes("STORY_BRANCH_MOVED"));
        expect(first).not.toHaveLength(0);
        for (const row of first) expect(row).toContain(`; ${RESTART_WAYS}`);
        const second = (await stops(repo, RUN, env)).split("\n").find((row) => row.includes("DEFECT_OPEN"));
        expect(second).toContain(`; ${RESTART_WAYS}`);
        // The record keeps the problem alone.
        const defects = await ofStep(repo.root, "defect");
        expect(defects).toHaveLength(1);
        expect(JSON.stringify(defects)).not.toContain("fx story restart");
      });
    }
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const row = (await stops(repo, RUN, {})).split("\n").find((item) => item.includes("DEFECT_OPEN"));
      expect(row).toContain("fx story retry");
      expect(row).not.toContain("fx story restart");
    });
    const paragraphs = (await readFile(join(repoRoot, "docs", "kernel", "fx-commands.md"), "utf8")).split(/\n\s*\n/);
    expect(paragraphs.filter((item) => ["fx story restart", "branch_moved", "test_tampering"].every((word) => item.includes(word)))).not.toHaveLength(0);
  });

  it("REQ-078/S-1/AC-4 records a second restart from the same story tip and ends its defect", async () => {
    await withStoryRepo(async (repo) => {
      for (const attempt of [1, 2]) {
        const { env } = await personDoc(repo);
        const tip = await git(["rev-parse", INTEGRATION], repo.root);
        expect(await stops(repo, RUN, env), `attempt ${String(attempt)}`).toContain("STORY_BRANCH_MOVED");
        // The person takes every commit off the branch: both restarts start from the integration tip.
        await git(["reset", "-q", "--hard", INTEGRATION], join(repo.worktrees, WORKTREE));
        const result = await fx(RESTART_ARGS, repo.root, { FX_ACTOR: "user" });
        expect(result.code, result.stdout + result.stderr).toBe(0);
        expect(result.stdout, `attempt ${String(attempt)}`).not.toContain("(finished)");
        const records = await ofStep(repo.root, "restarted");
        expect(records).toHaveLength(attempt);
        expect(records.at(-1)).toMatchObject({ from: tip, integration: tip });
        expect(await storyBranchExists(repo.root)).toBe(false);
      }
      await landsWithout(repo, PERSON_DOC);
    });
  });
});
