import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runStory } from "../../../src/loop/run.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import {
  fakeClaude,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const RED: FakeRun = { write: { [RED_TEST_FILE]: RED_TEST } };
const GREEN: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };
const STUCK: FakeRun = { write: { [MATH_FILE]: "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return n; }\n" } };

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

/** A clock that returns 2026-01-01T00:00:01.000Z, then one second later on each call. */
function tickingClock(): () => string {
  let seconds = 0;
  return () => {
    seconds += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
  };
}

async function open(repo: StoryRepo): Promise<StoryContext> {
  const story = await openStory(repo.root, TARGET);
  if (Array.isArray(story)) throw new Error(`cannot open ${TARGET}: ${JSON.stringify(story)}`);
  return story;
}

async function stepAt(repo: StoryRepo, step: string): Promise<string> {
  const record = (await jsonLines(repo.root, STEPS)).find((item) => item["target"] === TARGET && item["step"] === step);
  expect(record, `${step} record`).toBeDefined();
  expect(typeof record?.["at"], `${step} at`).toBe("string");
  return String(record?.["at"]);
}

describe("REQ-006/S-1 each record carries the time it is written", () => {
  it("REQ-006/S-1/AC-1 records of one run take successive times", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [RED, GREEN]);
      Object.assign(process.env, fake.env);
      const result = await runStory(await open(repo), tickingClock());
      expect(result.ok, JSON.stringify(result.entries)).toBe(true);
      const started = await stepAt(repo, "started");
      const red = await stepAt(repo, "red");
      const green = await stepAt(repo, "green");
      const landed = await stepAt(repo, "landed");
      expect(started < red).toBe(true);
      expect(red < green).toBe(true);
      expect(green < landed).toBe(true);
      const build = (await jsonLines(repo.root, GATES)).find((item) => item["stage"] === "build" && item["target"] === TARGET);
      expect(typeof build?.["at"]).toBe("string");
      const buildAt = String(build?.["at"]);
      expect(green < buildAt).toBe(true);
      expect(buildAt < landed).toBe(true);
    });
  }, 240_000);

  it("REQ-006/S-1/AC-2 a defect takes its own time", async () => {
    const project = PROJECT_FILES[".factory/project.yaml"]?.replace("max_green_runs: 3", "max_green_runs: 2") ?? "";
    await withStoryRepo(
      async (repo) => {
        const fake = await fakeClaude(join(repo.root, "..", "fake"), [RED, STUCK]);
        Object.assign(process.env, fake.env);
        const result = await runStory(await open(repo), tickingClock());
        expect(result.ok).toBe(false);
        expect(await fake.prompts()).toHaveLength(3);
        const red = await stepAt(repo, "red");
        const defect = await stepAt(repo, "defect");
        expect(red < defect).toBe(true);
      },
      { ".factory/project.yaml": project },
    );
  }, 240_000);
});
