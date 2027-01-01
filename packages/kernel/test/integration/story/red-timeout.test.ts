import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { calls, forgetCalls } from "../../support/check-calls.ts";
import { redGate, redStep } from "../../../src/loop/red.ts";
import type { StepOutcome } from "../../../src/loop/start.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { put } from "../../support/link-repo.ts";
import { fakeClaude, fx, git, jsonLines, NODE_RUNNER, RED_TEST_FILE, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const HOOK_FILE = "packages/kernel/test/unit/hook.test.ts";
const LATE_FILE = "packages/kernel/test/unit/late.test.ts";
const NEVER = "() => new Promise(() => undefined)";

const TEST_LATE = ['import { it } from "vitest";', `it("${TARGET}/AC-1 doubles", ${NEVER}, 50);`, ""].join("\n");
/** The same beside a test that throws a value with no message: Vitest writes `"failureMessages": [null]` for it. */
const LATE_BESIDE_OBJECT = `${TEST_LATE}it("${TARGET}/AC-2 halves", () => { throw { code: 1 }; });\n`;
const EACH_LATE = ['import { beforeEach, expect, it } from "vitest";', `beforeEach(${NEVER}, 50);`, `it("${TARGET}/AC-2 halves", () => { expect(1).toBe(2); });`, ""].join("\n");
const ALL_LATE = EACH_LATE.replaceAll("beforeEach", "beforeAll");
/** Honest reds that quote what Vitest says of a time-out: a label, a diff and a thrown error. */
const QUOTED = 'Test timed out in 50ms.\\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with \\"testTimeout\\".';
const QUOTES = [
  'import { expect, it } from "vitest";',
  `const QUOTED = "${QUOTED}";`,
  `it("${TARGET}/AC-1 doubles", () => { expect(1, \`Error: \${QUOTED}\`).toBe(2); });`,
  `it("${TARGET}/AC-2 halves", () => { expect(\`TestTimeoutError: \${QUOTED}\`).toBe("done"); });`,
  `it("${TARGET}/AC-2 halves a thrown one", () => { throw new Error(QUOTED); });`,
  "",
].join("\n");

/** Fails on an assertion, except in the runs where `late` holds: it then runs out of time. Its first run leaves a file git ignores. */
function slowTest(late: string): string {
  return [
    'import { existsSync, writeFileSync } from "node:fs";',
    'import { expect, it } from "vitest";',
    'const RAN = "node_modules/ran-once.txt";',
    "const first = !existsSync(RAN);",
    'writeFileSync(RAN, "");',
    `const late = ${late};`,
    `it("${TARGET}/AC-1 doubles", () => late ? new Promise(() => undefined) : expect(first).toBe(true), late ? 50 : 0);`,
    `it("${TARGET}/AC-2 halves", () => { expect(1).toBe(2); });`,
    "",
  ].join("\n");
}

async function startStory(repo: StoryRepo): Promise<StoryContext> {
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const story = await openStory(repo.root, TARGET);
  if (!("names" in story)) throw new Error(`cannot open ${TARGET}: ${JSON.stringify(story)}`);
  return story;
}

interface Found {
  readonly code: string;
  readonly message: string;
  readonly path?: string | undefined;
}

interface Gates {
  /** The problems after one real run of the three files. */
  readonly late: readonly Found[];
  /** The problems after a run where a test that throws an object stands beside the late one. */
  readonly besideObject: readonly Found[];
  /** The problems after a run where each test fails with a text that quotes a time-out, and no other file is late. */
  readonly quotes: readonly Found[];
}

let started: Promise<Gates> | undefined;

/** The problems of the red gate after real runs, shared by the tests of AC-3. */
const gates = (): Promise<Gates> =>
  (started ??= withStoryRepo(async (repo) => {
    const story = await startStory(repo);
    for (const [path, text] of [[RED_TEST_FILE, TEST_LATE], [HOOK_FILE, EACH_LATE], [LATE_FILE, ALL_LATE]] as const) await put(story.names.worktree, path, text);
    const late = (await redGate(story)).problems;
    await put(story.names.worktree, RED_TEST_FILE, LATE_BESIDE_OBJECT);
    const besideObject = (await redGate(story)).problems;
    await put(story.names.worktree, RED_TEST_FILE, QUOTES);
    for (const path of [HOOK_FILE, LATE_FILE]) await rm(join(story.names.worktree, path));
    return { late, besideObject, quotes: (await redGate(story)).problems };
  }));

async function expectTimeout(path: string, text: string, run: keyof Gates = "late"): Promise<void> {
  const found = (await gates())[run];
  const mine = found.filter((item) => item.path === path);
  expect(mine.map((item) => item.code), JSON.stringify(found)).toEqual(["RED_TEST_TIMEOUT"]);
  expect(mine[0]?.message).toContain(text);
}

/** What the red step did, in order: a run of the test author, or a run of the story's tests by the gate. */
function order(): string[] {
  return calls.flatMap((call) => {
    if (call.kind === "agent") return ["author"];
    return call.line.startsWith(NODE_RUNNER) && call.line.includes(RED_TEST_FILE) && !call.line.includes("vitest.integration.config.ts") ? ["gate"] : [];
  });
}

/** Runs the red step in this process, with a test author that writes `test` at each run. */
async function red(repo: StoryRepo, test: string): Promise<{ outcome: StepOutcome; steps: Record<string, unknown>[] }> {
  const story = await startStory(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: test } }]);
  for (const [name, value] of Object.entries(fake.env)) vi.stubEnv(name, value);
  const outcome = await redStep(story, () => new Date().toISOString());
  return { outcome, steps: await jsonLines(repo.root, STEPS) };
}

afterEach(() => {
  forgetCalls();
  vi.unstubAllEnvs();
});

describe("REQ-086/S-3 the time-outs of the installed Vitest", () => {
  it("REQ-086/S-3/AC-3 a test that exceeds its time limit is recognised", async () => {
    await expectTimeout(RED_TEST_FILE, `${TARGET}/AC-1 doubles`);
    // a test beside it that throws a value with no message does not hide it
    await expectTimeout(RED_TEST_FILE, `${TARGET}/AC-1 doubles`, "besideObject");
  });

  it("REQ-086/S-3/AC-3 a test whose beforeEach exceeds its time limit is recognised", async () => {
    await expectTimeout(HOOK_FILE, `${TARGET}/AC-2 halves`);
  });

  it("REQ-086/S-3/AC-3 a file whose beforeAll exceeds its time limit is recognised", async () => {
    await expectTimeout(LATE_FILE, LATE_FILE);
  });

  it("a test that fails with a text that quotes a time-out is a good red (PR 292, R1-1)", async () => {
    expect((await gates()).quotes).toEqual([]);
  });
});

describe("REQ-086/S-3 the red step and a test that ran out of time", () => {
  it("REQ-086/S-3/AC-4 a test out of time at the first run only passes at the second gate, with one run of the test author", async () => {
    await withStoryRepo(async (repo) => {
      // At the second run `first` is false, so the test fails on its assertion.
      const { outcome, steps } = await red(repo, slowTest("first"));
      expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
      expect(order()).toEqual(["author", "gate", "gate"]);
      expect(steps.map((record) => record["step"])).toEqual(["started", "committing", "red"]);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe(`test(${TARGET}): red`);
    });
  });

  it("REQ-086/S-3/AC-4 a test out of time at both runs is refused, after the second gate and before another run of the test author", async () => {
    await withStoryRepo(async (repo) => {
      const { outcome, steps } = await red(repo, slowTest("true"));
      expect(outcome.ok, JSON.stringify(outcome)).toBe(false);
      expect(order().slice(0, 4)).toEqual(["author", "gate", "gate", "author"]);
      const refused = steps.filter((record) => record["step"] === "red_refused");
      expect((refused[0]?.["problems"] as readonly Found[] | undefined)?.map((problem) => problem.code)).toEqual(["RED_TEST_TIMEOUT"]);
      expect(steps.map((record) => record["step"])).not.toContain("red");
    });
  });

  it("REQ-086/S-3/AC-4 a time-out beside another problem is refused with no second gate", async () => {
    await withStoryRepo(async (repo) => {
      const { outcome, steps } = await red(repo, slowTest("true").replace("expect(1).toBe(2)", "expect(1).toBe(1)"));
      expect(outcome.ok, JSON.stringify(outcome)).toBe(false);
      expect(order().slice(0, 3)).toEqual(["author", "gate", "author"]);
      const problems = steps.find((record) => record["step"] === "red_refused")?.["problems"] as readonly Found[] | undefined;
      expect(problems?.map((problem) => problem.code).sort()).toEqual(["RED_NOT_FAILING", "RED_TEST_TIMEOUT"]);
    });
  });
});
