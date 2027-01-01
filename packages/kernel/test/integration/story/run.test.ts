import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import { adopted, dropSteps, everything, integrationAt, ofStep, restoreWorktree } from "../../support/adopt-state.ts";
import { NPM_SECRET } from "../../support/fake-secrets.ts";
import { failingGit } from "../../support/failing-git.ts";
import { commitOnBranch, RESTART_ARGS } from "../../support/integration-commit.ts";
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
  redDone,
  RED_TEST,
  RED_TEST_FILE,
  REQ,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { commitWithSubject } from "../../support/tests-record.ts";

const INTEGRATION = "fx/REQ-010/integration";
const JUNK = "packages/kernel/src/junk.ts";

function line(step: string, state: string): RegExp {
  return new RegExp(`^${step} REQ-010/S-1: ${state}`, "m");
}

describe("REQ-004/S-7 fx story run, resumable", () => {
  it("REQ-004/S-7/AC-1 runs start, red, green and land end to end", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      for (const step of ["start", "red", "green", "land"]) expect(result.stdout).toMatch(line(step, "done"));
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
      expect((await fake.prompts()).length).toBe(2);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain("landed");
    });
  });

  it("REQ-004/S-7/AC-2 resumes after a crash in green from a clean worktree", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await mkdir(join(worktree, "packages/kernel/src"), { recursive: true });
      await writeFile(join(worktree, JUNK), 'export const junk: number = "x";\n');
      await writeFile(join(worktree, MATH_FILE), "export function double(\n");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toMatch(line("red", "skipped"));
      expect(result.stdout).toMatch(line("green", "done"));
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.find((record) => record["step"] === "discard")).toMatchObject({ target: TARGET, paths: [JUNK, MATH_FILE] });
      expect(await git(["ls-tree", "-r", "--name-only", INTEGRATION, "packages/kernel/src"], repo.root)).toBe(`packages/kernel/src/index.ts\n${MATH_FILE}`);
    });
  });

  it("REQ-004/S-7/AC-3 an already landed story runs nothing", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target: TARGET, step: "landed" });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("already landed");
      expect(await fake.calls()).toEqual([]);
      expect(await exists(join(repo.worktrees, "REQ-010-S-1"))).toBe(false);
    });
  });

  it("REQ-004/S-7/AC-4 an open defect blocks run until it is retried", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const blocked = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(blocked.code).toBe(1);
      expect(blocked.stdout).toMatch(/DEFECT_OPEN .*stuck/);
      expect(await fake.prompts()).toHaveLength(0);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("stuck");
      const retry = await fx(["story", "retry", TARGET, "--reason", "playbook fixed, try again", "--cause", "kernel"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const overrides = await jsonLines(repo.root, ".factory/state/overrides.jsonl");
      expect(overrides.at(-1)).toMatchObject({ stage: "build", target: TARGET, reason: "playbook fixed, try again", by: "Ada", previous_result: "fail" });
      const again = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(again.code, again.stdout + again.stderr).toBe(0);
      expect(again.stdout).toMatch(line("red", "skipped"));
      expect(again.stdout).toMatch(line("green", "done"));
      expect(await fake.prompts()).toHaveLength(1);
    });
  });
});

const CHECKLIST = `${REQ}/checklists/build-S-1.yaml`;
const GATES = ".factory/state/gates.jsonl";
const DEVELOPER = "Make the failing tests of story";

describe("REQ-074/S-1 fx story run adopts a commit without its record", () => {
  it("REQ-074/S-1/AC-1 adopts a red commit without its record, then runs the developer once", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const commit = await commitWithSubject(repo.root, "fx/REQ-010/S-1", `test(${TARGET}): red`);
      const [removed] = await dropSteps(repo.root, ["red"]);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(adopted("red", commit));
      const reds = await ofStep(repo.root, "red");
      expect(reds).toHaveLength(1);
      expect(removed?.["tests"]).toBeDefined();
      expect(removed?.["story"]).toBeDefined();
      expect(reds[0]?.["tests"]).toEqual(removed?.["tests"]);
      expect(reds[0]?.["story"]).toEqual(removed?.["story"]);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(true);
    });
  });

  it("REQ-074/S-1/AC-1 adopts before an open defect stops the run", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const [removed] = await dropSteps(repo.root, ["red"]);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("DEFECT_OPEN");
      expect(await fake.prompts()).toEqual([]);
      const reds = await ofStep(repo.root, "red");
      expect(reds).toHaveLength(1);
      expect(reds[0]?.["tests"]).toEqual(removed?.["tests"]);
    });
  });

  it("REQ-074/S-1/AC-2 refuses to land without a green record, then the run adopts the green commit and lands", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const commit = await commitWithSubject(repo.root, "fx/REQ-010/S-1", `feat(${TARGET}): green`);
      await dropSteps(repo.root, ["green"]);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const refused = await fx(["story", "land", TARGET], repo.root);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.stdout).toContain("GREEN_MISSING");
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
      expect(await ofStep(repo.root, "landed")).toEqual([]);

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(adopted("green", commit));
      expect(await ofStep(repo.root, "green")).toHaveLength(1);
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe(`land(${TARGET})`);
      expect(await fake.prompts()).toEqual([]);
    });
  });
});

/** Lands REQ-010/S-1; returns its merge commit. */
async function landedStory(repo: StoryRepo): Promise<string> {
  await greenDone(repo);
  const result = await fx(["story", "land", TARGET], repo.root);
  if (result.code !== 0) throw new Error(`land failed: ${result.stdout}${result.stderr}`);
  return commitWithSubject(repo.root, INTEGRATION, `land(${TARGET})`);
}

/** Runs the story twice: the first run finishes the landing with no agent and no check, the second one changes nothing. Returns what the first one printed. */
async function expectFinished(repo: StoryRepo, state: string): Promise<string> {
  const gates = await readFile(join(repo.root, GATES), "utf8");
  const fake = await fakeClaude(join(repo.root, "..", "fake-finish"), [{ exit: 1 }]);
  const first = await fx(["story", "run", TARGET], repo.root, fake.env);
  expect(first.code, `${state}: ${first.stdout}${first.stderr}`).toBe(0);
  const landed = await ofStep(repo.root, "landed");
  expect(landed, state).toHaveLength(1);
  const held = (await git(["show", `${INTEGRATION}:${STEPS}`], repo.root)).split("\n");
  expect(held.filter((row) => row === JSON.stringify(landed[0])), state).toHaveLength(1);
  expect(await git(["show", `${INTEGRATION}:${CHECKLIST}`], repo.root), state).toBe((await readFile(join(repo.root, CHECKLIST), "utf8")).trim());
  expect(await exists(join(repo.worktrees, "REQ-010-S-1")), state).toBe(false);
  expect(await readFile(join(repo.root, GATES), "utf8"), state).toBe(gates);

  const before = await everything(repo.root);
  const second = await fx(["story", "run", TARGET], repo.root, fake.env);
  expect(second.code, `${state}: ${second.stdout}${second.stderr}`).toBe(0);
  expect(await everything(repo.root), state).toEqual(before);
  expect(await fake.prompts(), state).toEqual([]);
  return first.stdout;
}

describe("REQ-074/S-1 fx story run finishes a landing", () => {
  it("REQ-074/S-1/AC-3 finishes a landing cut after its merge, at each point, and never the one of a restarted attempt", async () => {
    await withStoryRepo(async (repo) => {
      const merge = await landedStory(repo);

      await integrationAt(repo.root, merge);
      await dropSteps(repo.root, ["landed"]);
      await restoreWorktree(repo);
      await expectFinished(repo, "no landed record");

      await integrationAt(repo.root, merge);
      await restoreWorktree(repo);
      await expectFinished(repo, "landed, no state commit");

      // The state commit of the other story brings every record line, the `landed` one of this story too, but not its checklist.
      await integrationAt(repo.root, merge);
      await restoreWorktree(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: "REQ-010/S-2", step: "landed" });
      await commitOnBranch(repo.root, { "packages/kernel/src/square.ts": "export const square = 1;\n" }, INTEGRATION, "land(REQ-010/S-2)");
      const other = await commitOnBranch(repo.root, { [STEPS]: await readFile(join(repo.root, STEPS), "utf8") }, INTEGRATION, "state(REQ-010/S-2): records");
      await expectFinished(repo, "landed, no state commit, another story landed since");
      expect(await git(["merge-base", other, INTEGRATION], repo.root)).toBe(other);

      const tip = await git(["rev-parse", INTEGRATION], repo.root);
      await restoreWorktree(repo);
      await expectFinished(repo, "only the worktree is left");
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(tip);

      // A changed file that git does not list: the person marked it.
      const left = await restoreWorktree(repo);
      const note = join(left, MATH_FILE);
      await git(["update-index", "--assume-unchanged", MATH_FILE], left);
      await writeFile(note, "a person's text\n");
      const refused = await fx(["story", "run", TARGET], repo.root, await failingGit(join(repo.root, "..", "no-copy"), "write-tree"));
      expect(refused.code, refused.stdout + refused.stderr).not.toBe(0);
      expect(refused.stdout + refused.stderr).toContain("WORKTREE_NOT_COPIED");
      expect(await readFile(note, "utf8")).toBe("a person's text\n");
      const cut = await fx(["story", "run", TARGET], repo.root, await failingGit(join(repo.root, "..", "no-removal"), "remove"));
      expect(cut.code, cut.stdout + cut.stderr).not.toBe(0);
      const kept = await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1/"], repo.root);
      expect(kept).not.toBe("");
      expect(cut.stdout + cut.stderr).toContain(`git show --stat ${kept}`);
      expect(await git(["show", `${kept}:${MATH_FILE}`], repo.root)).toBe("a person's text");
      await expectFinished(repo, "a removal that failed after the copy");

      // Git leaves what stands in place of a file that a mark leaves out: it is in the copy, and the worktree goes anyway.
      const marked = await restoreWorktree(repo);
      await git(["update-index", "--skip-worktree", MATH_FILE], marked);
      await rm(join(marked, MATH_FILE));
      await mkdir(join(marked, MATH_FILE));
      await writeFile(join(marked, MATH_FILE, "mine.txt"), "mine\n");
      await expectFinished(repo, "a folder in place of a file that a mark leaves out");
      const last = (await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1/"], repo.root)).split("\n").at(-1);
      expect(await git(["show", `${last ?? ""}:${MATH_FILE}/mine.txt`], repo.root)).toBe("mine");

      await integrationAt(repo.root, merge);
      await dropSteps(repo.root, ["landed"]);
      await restoreWorktree(repo);
      const restart = await fx(RESTART_ARGS, repo.root);
      expect(restart.code, restart.stdout + restart.stderr).toBe(0);
      const fake = await fakeClaude(join(repo.root, "..", "fake-restarted"), [{}]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.stdout).not.toContain("adopted");
      const prompts = await fake.prompts();
      expect(prompts.length, result.stdout + result.stderr).toBeGreaterThan(0);
      expect(prompts[0]?.startsWith("Write the failing tests of story")).toBe(true);
      const mine = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET).map((row) => row["step"]);
      const after = mine.slice(mine.lastIndexOf("restarted") + 1);
      expect(after.filter((step) => ["red", "green", "landed"].includes(String(step)))).toEqual([]);
    });
  });

  it("REQ-074/S-1/AC-3 writes no landed record when the records to commit hold a secret", async () => {
    await withStoryRepo(async (repo) => {
      const merge = await landedStory(repo);
      await integrationAt(repo.root, merge);
      await dropSteps(repo.root, ["landed"]);
      await restoreWorktree(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "alert", detail: NPM_SECRET });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("SECRET_FOUND");
      expect(output).not.toContain(NPM_SECRET);
      expect(await ofStep(repo.root, "landed")).toEqual([]);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(merge);
      expect(await fake.prompts()).toEqual([]);
    });
  });
});

/**
 * Cuts `fx story restart` after its `restarted` record: a locked worktree makes the removal fail, so the old branch stays.
 * Returns the steps that the next run then records from the abandoned attempt.
 */
async function stepsAfterCutRestart(repo: StoryRepo, worktree: string): Promise<string[]> {
  await git(["worktree", "lock", worktree], repo.root);
  await fx(RESTART_ARGS, repo.root);
  await git(["worktree", "unlock", worktree], repo.root).catch(() => "");
  const fake = await fakeClaude(join(repo.root, "..", "fake-cut"), [{ exit: 1 }]);
  await fx(["story", "run", TARGET], repo.root, fake.env);
  const steps = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET).map((row) => String(row["step"]));
  const at = steps.lastIndexOf("restarted");
  return at === -1 ? [] : steps.slice(at + 1).filter((step) => ["red", "green", "landed"].includes(step));
}

/** The record lines of the integration tip that a run removes when the main checkout does not hold them. */
async function linesLostByRun(repo: StoryRepo): Promise<string[]> {
  await landedStory(repo);
  const other = JSON.stringify({ at: new Date().toISOString(), level: "L0", target: "REQ-010/S-2", step: "landed" });
  const text = await readFile(join(repo.root, STEPS), "utf8");
  await commitOnBranch(repo.root, { [STEPS]: `${text}${other}\n` }, INTEGRATION, "state(REQ-010/S-2): records");
  await writeFile(join(repo.root, STEPS), "");
  const before = (await git(["show", `${INTEGRATION}:${STEPS}`], repo.root)).split("\n");
  const fake = await fakeClaude(join(repo.root, "..", "fake-lost"), [{ exit: 1 }]);
  await fx(["story", "run", TARGET], repo.root, fake.env);
  const after = (await git(["show", `${INTEGRATION}:${STEPS}`], repo.root)).split("\n");
  return before.filter((row) => !after.includes(row));
}

describe("REQ-074/S-1 fx story run after a cut, review findings", () => {
  // Three findings share the last test that the budget leaves to AC-3: soft assertions, so that each one shows its own failure.
  it("REQ-074/S-1/AC-3 never adopts an attempt whose restart was cut, keeps the records of the integration tip, and finishes a worktree removed in part", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await commitOnBranch(repo.root, { "docs/note.md": "x\n" });
      expect.soft(await stepsAfterCutRestart(repo, worktree), "restart cut, commits of the old attempt").toEqual([]);
    });

    await withStoryRepo(async (repo) => {
      const merge = await landedStory(repo);
      await integrationAt(repo.root, merge);
      await dropSteps(repo.root, ["landed"]);
      expect.soft(await stepsAfterCutRestart(repo, await restoreWorktree(repo)), "restart cut, merge of the old attempt").toEqual([]);
    });

    await withStoryRepo(async (repo) => {
      expect.soft(await linesLostByRun(repo), "records of the integration tip that were lost").toEqual([]);
    });

    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const locked = join(worktree, ".vitest", "locked");
      await mkdir(locked, { recursive: true });
      await writeFile(join(locked, "file"), "");
      await chmod(locked, 0o500);
      await fx(["story", "land", TARGET], repo.root);
      // The cause is gone: the next run can finish.
      if (await exists(locked)) await chmod(locked, 0o700);
      const result = await fx(["story", "run", TARGET], repo.root);
      expect.soft(result.code, `worktree removed in part: ${result.stdout}${result.stderr}`).toBe(0);
      expect.soft(await exists(worktree), "worktree removed in part").toBe(false);
    });
  });

  it("REQ-074/S-1/AC-2 writes no green record for a green commit that the agent made itself, whose tests fail", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      // The agent commits wrong code under the kernel's subject, then the usage limit stops it before any check.
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [
        { write: { [MATH_FILE]: "export const double = 1;\n" }, commit: `feat(${TARGET}): green`, output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      await fx(["story", "run", TARGET], repo.root, fake.env);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const said = result.stdout + result.stderr;
      // The commit was undone when the paused run ended, so its file is a leftover and the green step runs again.
      expect(await ofStep(repo.root, "discard"), said).toMatchObject([{ paths: [MATH_FILE], reason: "leftovers of an interrupted run" }]);
      expect(result.code, said).toBe(0);
      expect(await ofStep(repo.root, "green"), said).toHaveLength(1);
      expect(await ofStep(repo.root, "landed"), said).toHaveLength(1);
    });
  });
});
