import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { calls, commandsWith, forgetCalls, hooks, PROFILE, profileWithRule, type NotedAgent } from "../../support/check-calls.ts";
import { greenStep } from "../../../src/loop/green.ts";
import { landStep } from "../../../src/loop/land.ts";
import { redStep } from "../../../src/loop/red.ts";
import { runStory } from "../../../src/loop/run.ts";
import type { StepOutcome } from "../../../src/loop/start.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { exists } from "../../../src/loop/util.ts";
import { commitByHand } from "../../support/hand-commits.ts";
import { moveIntegration } from "../../support/integration-commit.ts";
import { put } from "../../support/link-repo.ts";
import { folderWithFile, lock, removeLocked } from "../../support/locked-folders.ts";
import { spawnLogEnv } from "../../support/spawn-log.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  NODE_RUNNER,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  redDone,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
/** The command of the profile's rule, which passes and changes nothing. */
const RULE = "echo fx-noted-rule";
const RULE_FILES = { [PROFILE]: await profileWithRule(RULE) };
/** An ignored file of the worktree, outside the tool caches. */
const IGNORED = "node_modules/own-note.txt";

const RED: FakeRun = { write: { [RED_TEST_FILE]: RED_TEST } };
const GREEN: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };
const NO_FINDING: FakeRun = { write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } };

afterEach(() => {
  forgetCalls();
  vi.unstubAllEnvs();
});

const clock = (): string => new Date().toISOString();

async function open(repo: StoryRepo): Promise<StoryContext> {
  const story = await openStory(repo.root, TARGET);
  if (!("names" in story)) throw new Error(`cannot open ${TARGET}: ${JSON.stringify(story)}`);
  return story;
}

/** Makes the steps of this process play `runs`. */
async function playAgents(repo: StoryRepo, runs: readonly FakeRun[]): Promise<void> {
  const fake = await fakeClaude(join(repo.root, "..", "fake-here"), runs);
  for (const [name, value] of Object.entries(fake.env)) vi.stubEnv(name, value);
}

function expectDone(outcome: StepOutcome): void {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
}

/** The place in `calls` of the developer's only run, and the run. */
function developerRun(): { readonly at: number; readonly run: NotedAgent } {
  const runs = calls.filter((call) => call.kind === "agent").filter((call) => call.agent === "developer");
  const [run] = runs;
  if (run === undefined || runs.length > 1) throw new Error(`the developer ran ${String(runs.length)} times`);
  return { at: calls.indexOf(run), run };
}

interface BuildRecord {
  readonly result?: unknown;
  readonly problems?: unknown;
  readonly reuse?: { readonly reused?: unknown; readonly checked_at?: unknown; readonly identity?: unknown };
}

async function buildRecords(repo: StoryRepo): Promise<BuildRecord[]> {
  return (await jsonLines(repo.root, GATES)).filter((record) => record["stage"] === "build" && record["target"] === TARGET);
}

/** `fx story run` in this process: the landing must use the checks of the green step. */
async function expectReused(runs: readonly FakeRun[], files: Readonly<Record<string, string>>): Promise<void> {
  await withStoryRepo(async (repo) => {
    await playAgents(repo, runs);
    const context = await open(repo);
    let listed: string[] | undefined;
    hooks.before = async () => {
      const developed = calls.some((call) => call.kind === "agent" && call.agent === "developer");
      if (developed) listed ??= (await git(["ls-files"], context.names.worktree)).split("\n");
    };
    const result = await runStory(context, clock);
    expect(result.ok, JSON.stringify(result.entries)).toBe(true);
    expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/integration^"], repo.root)).toBe(`land(${TARGET})`);
    expect(calls.filter((call) => call.kind === "agent")).toHaveLength(runs.length);

    const developer = developerRun();
    expect(commandsWith(RULE, developer.at)).toHaveLength(1);
    expect(listed).toContain(MATH_FILE);
    const records = await buildRecords(repo);
    expect(records).toHaveLength(1);
    expect(records[0]?.result).toBe("pass");
    const reuse = records[0]?.reuse;
    expect(reuse?.reused).toBe(true);
    expect(reuse?.identity).toMatch(/^[0-9a-f]{64}$/);
    expect(Date.parse(String(reuse?.checked_at))).toBeGreaterThan(developer.run.endedAt);
  }, { ...RULE_FILES, ...files });
}

describe("the landing after the checks of the green step", () => {
  it("REQ-081/S-2/AC-1 a story with the review off lands on the checks of the green step", async () => {
    await expectReused([RED, GREEN], {});
  });

  it("REQ-081/S-2/AC-1 a story whose reviewer finds nothing lands on the checks of the green step", async () => {
    await expectReused([RED, GREEN, NO_FINDING], REVIEW_ON);
  });
});

interface Landing {
  readonly outcome: StepOutcome;
  readonly record: BuildRecord | undefined;
}

/** The green step, then `change`, then the landing, all in this process: the landing must run the checks again. */
async function landAfter(repo: StoryRepo, change: (worktree: string) => Promise<unknown>): Promise<Landing> {
  const worktree = await redDone(repo);
  await put(worktree, IGNORED, "one\n");
  await playAgents(repo, [GREEN]);
  const context = await open(repo);
  expectDone(await greenStep(context, clock));
  await change(worktree);
  const from = calls.length;
  const outcome = await landStep(context, clock);
  expect(commandsWith(RULE, from), JSON.stringify(outcome)).toHaveLength(1);
  const records = await buildRecords(repo);
  expect(records).toHaveLength(1);
  return { outcome, record: records[0] };
}

describe("a change between the checks and the landing", () => {
  it("REQ-081/S-2/AC-2 canary: an ignored file that changes makes the checks run again", async () => {
    await withStoryRepo(async (repo) => {
      const { outcome, record } = await landAfter(repo, (worktree) => put(worktree, IGNORED, "two\n"));
      expectDone(outcome);
      expect(record?.reuse).toEqual({ reused: false, differs: "files" });
    }, RULE_FILES);
  });

  it("REQ-081/S-2/AC-2 canary: a new commit of the integration branch makes the checks run again", async () => {
    await withStoryRepo(async (repo) => {
      const { outcome, record } = await landAfter(repo, () => moveIntegration(repo.root));
      expectDone(outcome);
      expect(record?.reuse).toEqual({ reused: false, differs: "base" });
    }, RULE_FILES);
  });

  it("REQ-081/S-2/AC-2 canary: a review fix that breaks a story test does not land on the checks made before it", async () => {
    await withStoryRepo(async (repo) => {
      const broken = { [MATH_FILE]: MATH_GOOD.replace("n * 2", "n * 3") };
      const { outcome, record } = await landAfter(repo, (worktree) => commitByHand(worktree, `feat(${TARGET}): review fix`, broken));
      expect(outcome.ok).toBe(false);
      expect(record?.result).toBe("fail");
      expect(JSON.stringify(record?.problems)).toContain("story-tests-green");
      expect(record?.reuse).toEqual({ reused: false, differs: "files" });
    }, RULE_FILES);
  });
});

describe("a landing by a new command", () => {
  it("REQ-081/S-2/AC-4 canary: it runs the checks, whatever a record says of an earlier check", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const at = clock();
      const reuse = { reused: true, checked_at: at, identity: "a".repeat(64) };
      await appendLine(repo.root, GATES, { at, level: "L0", stage: "build", target: TARGET, result: "pass", problems: [], fingerprints: {}, overridden: false, reuse });
      const result = await fx(["story", "land", TARGET], repo.root, spawnLogEnv(join(repo.root, "..", "spawned.jsonl")));
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const spawned = await jsonLines(join(repo.root, ".."), "spawned.jsonl");
      expect(spawned.filter((line) => JSON.stringify(line).includes(RULE))).toHaveLength(1);
      const records = await buildRecords(repo);
      expect(records).toHaveLength(2);
      expect(records[1]?.result).toBe("pass");
      expect(records[1]?.reuse).toEqual({ reused: false, differs: "none_kept" });
    }, RULE_FILES);
  });
});

const RUNNER = NODE_RUNNER;

/** The red step, `change`, then the green step, all in this process. */
async function developAfterRed(repo: StoryRepo, change: (worktree: string) => Promise<unknown>): Promise<{ readonly red: string; readonly again: readonly string[]; readonly prompt: string }> {
  const start = await fx(["story", "start", TARGET], repo.root);
  expect(start.code, start.stdout + start.stderr).toBe(0);
  await playAgents(repo, [RED, GREEN]);
  const context = await open(repo);
  await put(context.names.worktree, IGNORED, "one\n");
  expectDone(await redStep(context, clock));
  const red = failingOutput(commandsWith(RUNNER).map((command) => command.output));
  await change(context.names.worktree);
  const from = calls.length;
  expectDone(await greenStep(context, clock));
  const developer = developerRun();
  const again = commandsWith(RUNNER, from).filter((command) => calls.indexOf(command) < developer.at).map((command) => command.output);
  return { red, again, prompt: developer.run.prompt };
}

/** What the runner printed of the failing story tests, with the times of that very run. */
function failingOutput(outputs: readonly string[]): string {
  // The integration runner finds no file of its own, and says so with the names it was given.
  const failing = outputs.filter((output) => output.includes("FAIL"));
  expect(failing).toHaveLength(1);
  const text = (failing[0] ?? "").trim();
  expect(text).toMatch(/Duration/);
  return text;
}

describe("the developer step after the red step", () => {
  it("REQ-081/S-2/AC-5 the developer gets the output of the red run; the story tests run again before it only when a file changed", async () => {
    await withStoryRepo(async (repo) => {
      const { red, again, prompt } = await developAfterRed(repo, () => Promise.resolve());
      expect(again).toEqual([]);
      expect(prompt).toContain(red);
    });
    forgetCalls();
    await withStoryRepo(async (repo) => {
      const { red, again, prompt } = await developAfterRed(repo, (worktree) => put(worktree, IGNORED, "two\n"));
      expect(prompt).toContain(failingOutput(again));
      expect(prompt).not.toContain(red);
    });
  });
});

describe("a kept result that cannot be compared", () => {
  it("REQ-081/S-2/AC-6 canary: a tool cache that cannot be removed makes the checks run again", async () => {
    await withStoryRepo(async (repo) => {
      const caches = join(repo.worktrees, "REQ-010-S-1", "node_modules", ".vitest");
      try {
        const { outcome, record } = await landAfter(repo, async () => {
          await rm(caches, { recursive: true, force: true });
          const folder = folderWithFile(join(caches, "locked"));
          lock(0o500, folder);
          hooks.before = () => {
            hooks.before = undefined;
            lock(0o700, folder);
          };
        });
        expectDone(outcome);
        expect(record?.result).toBe("pass");
        expect(record?.reuse).toEqual({ reused: false, differs: "unreadable" });
        expect(await exists(join(repo.worktrees, "REQ-010-S-1"))).toBe(false);
      } finally {
        removeLocked(caches);
      }
    }, RULE_FILES);
  });
});
