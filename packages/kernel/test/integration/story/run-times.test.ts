import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runStory } from "../../../src/loop/run.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import {
  fakeClaude,
  fx,
  git,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  SUCCESS_OUTPUT,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const TIMES = ".factory/state/times.jsonl";
const INTEGRATION = "fx/REQ-010/integration";
const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const TWO_GREEN_RUNS = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("max_green_runs: 3", "max_green_runs: 2") };

const RED: FakeRun = { write: { [RED_TEST_FILE]: RED_TEST } };
const GREEN: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };
const STUCK: FakeRun = { write: { [MATH_FILE]: MATH_GOOD.replace("n / 2", "n") } };
const NO_FINDING: FakeRun = { write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** `run`, whose output starts after `delayMs`. */
async function slow(run: FakeRun, delayMs: number): Promise<FakeRun> {
  const lines = (await readFile(SUCCESS_OUTPUT, "utf8")).split("\n").filter((line) => line !== "");
  return { ...run, stream: lines.map((line, index) => ({ line, delayMs: index === 0 ? delayMs : 0 })) };
}

type Line = Readonly<Record<string, unknown>>;

const ms = (line: Line | undefined, part: string): number => {
  expect(typeof line?.[part], part).toBe("number");
  return Number(line?.[part]);
};

/** The only line of `step`. */
function lineOf(lines: readonly Line[], step: string): Line | undefined {
  const own = lines.filter((line) => line["step"] === step);
  expect(own, step).toHaveLength(1);
  return own[0];
}

function expectWithinWall(line: Line | undefined): void {
  expect(ms(line, "agents_ms") + ms(line, "checks_ms") + ms(line, "asleep_ms")).toBeLessThanOrEqual(ms(line, "wall_ms"));
}

describe("REQ-081/S-3 the time of each step of fx story run", () => {
  it("REQ-081/S-3/AC-2 each step of a landed story has one line, and the landing commits those before it", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [RED, await slow(GREEN, 2100), NO_FINDING]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const lines = await jsonLines(repo.root, TIMES);
      expect(lines.map((line) => [line["target"], line["step"], line["ok"]])).toEqual(["red", "green", "review", "land"].map((step) => [TARGET, step, true]));
      for (const line of lines) expectWithinWall(line);
      const green = lineOf(lines, "green");
      expect(ms(green, "agents_ms")).toBeGreaterThanOrEqual(2000);
      expect(ms(green, "checks_ms")).toBeGreaterThan(0);
      expect(ms(lineOf(lines, "review"), "agents_ms")).toBeGreaterThan(0);

      expect(await git(["log", "-1", "--format=%s", INTEGRATION], repo.root)).toBe(`state(${TARGET}): records`);
      const committed = (await git(["show", `${INTEGRATION}:${TIMES}`], repo.root)).split("\n").map((line) => JSON.parse(line) as Line);
      expect(committed).toEqual(lines.slice(0, 3));
    }, REVIEW_ON);
  });

  it("REQ-081/S-3/AC-3 a step that fails has its line", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [RED, STUCK]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const lines = await jsonLines(repo.root, TIMES);
      expect(lines.map((line) => [line["step"], line["ok"]])).toEqual([["red", true], ["green", false]]);
    }, TWO_GREEN_RUNS);
  });

  it("REQ-081/S-3/AC-3 canary: a record that cannot be written does not stop the landing", async () => {
    await withStoryRepo(async (repo) => {
      await mkdir(join(repo.root, TIMES), { recursive: true });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [RED, GREEN]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "--format=%s", INTEGRATION], repo.root)).toContain(`land(${TARGET})`);
      expect(result.stdout + result.stderr).toMatch(/warning.*times\.jsonl/i);
    });
  });
});

async function open(repo: StoryRepo): Promise<StoryContext> {
  const story = await openStory(repo.root, TARGET);
  if (!("names" in story)) throw new Error(`cannot open ${TARGET}: ${JSON.stringify(story)}`);
  return story;
}

/** Real time for the stopwatch to take a tick of the moved clock. */
const TICK_MS = 2100;

async function moveClock(byMs: number): Promise<void> {
  vi.setSystemTime(Date.now() + byMs);
  await sleep(TICK_MS);
}

describe("REQ-081/S-3 the sleep of the computer during a step", () => {
  it("REQ-081/S-3/AC-6 an hour of sleep while the developer works is asleep time, and shorter gaps are work", async () => {
    await withStoryRepo(async (repo) => {
      const release = join(repo.root, "..", "release");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [RED, { ...GREEN, until: release }]);
      for (const [name, value] of Object.entries(fake.env)) vi.stubEnv(name, value);
      const running = runStory(await open(repo), () => new Date().toISOString());
      try {
        await vi.waitFor(async () => { expect(await fake.prompts()).toHaveLength(2); }, { timeout: 90_000, interval: 100 });
        // Only `Date` is faked; it still moves on with the real time.
        vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
        for (let count = 0; count < 4; count += 1) await moveClock(30_000);
        await moveClock(3_600_000);
      } finally {
        await writeFile(release, "");
        await Promise.allSettled([running]);
      }
      const result = await running;
      expect(result.ok, JSON.stringify(result.entries)).toBe(true);

      const green = lineOf(await jsonLines(repo.root, TIMES), "green");
      expect(ms(green, "asleep_ms")).toBeGreaterThanOrEqual(3_590_000);
      expect(ms(green, "asleep_ms")).toBeLessThanOrEqual(3_700_000);
      expect(ms(green, "agents_ms")).toBeGreaterThanOrEqual(120_000);
      expect(ms(green, "agents_ms")).toBeLessThan(600_000);
      expectWithinWall(green);
    });
  });
});
