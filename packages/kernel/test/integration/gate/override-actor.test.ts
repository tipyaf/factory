import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTOR_MISSING, appendLine, fx, jsonLines, stateFiles, STEPS, STORY, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const CORRECTIONS = ".factory/state/corrections.jsonl";
const REASON = "the build failure is a known flake";

async function failingBuild(repo: StoryRepo): Promise<void> {
  await appendLine(repo.root, GATES, {
    at: new Date().toISOString(),
    level: "L0",
    stage: "build",
    target: TARGET,
    result: "fail",
    problems: [{ code: "TESTS_FAILED", message: "a test failed", line: 0 }],
    fingerprints: {},
    overridden: false,
  });
}

function override(repo: StoryRepo, actor: string): ReturnType<typeof fx> {
  return fx(["gate", "override", "build", TARGET, "--reason", REASON, "--cause", "test"], repo.root, { FX_ACTOR: actor });
}

describe("REQ-025/S-4 overrides and corrections name their actor", () => {
  it("REQ-025/S-4/AC-2 an override records the declared actor, and is refused without one", async () => {
    await withStoryRepo(async (repo) => {
      await failingBuild(repo);
      const first = await override(repo, "orchestrator");
      expect(first.code, first.stdout + first.stderr).toBe(0);
      await failingBuild(repo);
      const second = await override(repo, "");
      expect(second.code, second.stdout + second.stderr).toBe(1);
      const overrides = await jsonLines(repo.root, OVERRIDES);
      expect(overrides).toHaveLength(1);
      expect(overrides[0]).toMatchObject({ stage: "build", target: TARGET, actor: "orchestrator", by: "Ada" });
    });
  });

  it("REQ-025/S-4/AC-3 a retry and a correction record the declared actor", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: "REQ-010/S-2", step: "landed" });
      const env = { FX_ACTOR: "user" };
      const retry = await fx(["story", "retry", TARGET, "--reason", "playbook fixed, try again", "--cause", "kernel"], repo.root, env);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const correct = await fx(["story", "correct", "REQ-010/S-2", "--reason", "fixture spelled apart by hand", "--cause", "kernel"], repo.root, env);
      expect(correct.code, correct.stdout + correct.stderr).toBe(0);
      expect((await jsonLines(repo.root, OVERRIDES)).at(-1)).toMatchObject({ target: TARGET, actor: "user", by: "Ada" });
      expect((await jsonLines(repo.root, CORRECTIONS)).at(-1)).toMatchObject({ target: "REQ-010/S-2", actor: "user", by: "Ada" });
    });
  });

  it("REQ-025/S-4/AC-4 an invalid actor stops the override before it writes", async () => {
    await withStoryRepo(async (repo) => {
      await failingBuild(repo);
      const gatesBefore = await jsonLines(repo.root, GATES);
      const overridesBefore = await jsonLines(repo.root, OVERRIDES);
      const result = await override(repo, "Ada");
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("ACTOR_INVALID");
      expect(await jsonLines(repo.root, GATES)).toEqual(gatesBefore);
      expect(await jsonLines(repo.root, OVERRIDES)).toEqual(overridesBefore);
    });
  });
});

const NO_ACTOR = { FX_ACTOR: "" };
const MISSING_LINE = `${ACTOR_MISSING.code} ${ACTOR_MISSING.message}`;

describe("REQ-056/S-3 a decision without a declared actor is refused", () => {
  it("REQ-056/S-3/AC-3 an override is refused in text and in JSON, after a usage error and before the gates are read", async () => {
    await withStoryRepo(async (repo) => {
      await failingBuild(repo);
      const before = await stateFiles(repo.root);
      const args = ["gate", "override", "build", TARGET, "--reason", REASON, "--cause", "test"];

      const usage = await fx(["gate", "override", "build", TARGET, "--reason", REASON], repo.root, NO_ACTOR);
      expect(usage.code, usage.stdout + usage.stderr).toBe(2);

      const text = await fx(args, repo.root, NO_ACTOR);
      expect(text.code, text.stdout + text.stderr).toBe(1);
      expect(text.stdout.split("\n")).toContain(MISSING_LINE);

      const json = await fx(["--json", ...args], repo.root, NO_ACTOR);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      expect(JSON.parse(json.stdout)).toEqual({ problems: [ACTOR_MISSING] });

      // S-2 has no build record: reading the gates first would report OVERRIDE_NOTHING.
      const nothing = await fx(["gate", "override", "build", "REQ-010/S-2", "--reason", REASON, "--cause", "test"], repo.root, NO_ACTOR);
      expect(nothing.code, nothing.stdout + nothing.stderr).toBe(1);
      expect(nothing.stdout.split("\n")).toContain(MISSING_LINE);
      expect(nothing.stdout).not.toContain("OVERRIDE_NOTHING");

      expect(await stateFiles(repo.root)).toEqual(before);
    });
  });

  it("REQ-056/S-3/AC-4 a retry and a correction are refused, after a usage error and a missing project", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: "REQ-010/S-2", step: "landed" });
      const before = await stateFiles(repo.root);
      const retryArgs = ["story", "retry", TARGET, "--reason", "playbook fixed, try again", "--cause", "kernel"];
      const correctArgs = ["story", "correct", "REQ-010/S-2", "--reason", "fixture spelled apart by hand", "--cause", "kernel"];

      for (const args of [retryArgs, correctArgs]) {
        const usage = await fx(args.slice(0, -2), repo.root, NO_ACTOR);
        expect(usage.code, usage.stdout + usage.stderr).toBe(2);
        const outside = await fx(args, join(repo.root, ".."), NO_ACTOR);
        expect(outside.code, outside.stdout + outside.stderr).toBe(2);
      }

      for (const args of [retryArgs, correctArgs]) {
        const refused = await fx(args, repo.root, NO_ACTOR);
        expect(refused.code, refused.stdout + refused.stderr).toBe(1);
        expect(refused.stdout.split("\n")).toContain(MISSING_LINE);
      }
      const json = await fx([...correctArgs, "--json"], repo.root, NO_ACTOR);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      expect(JSON.parse(json.stdout)).toEqual({ problems: [ACTOR_MISSING] });

      expect(await stateFiles(repo.root)).toEqual(before);
    });
  });
});

describe("REQ-056/S-5 a decision command is refused inside an agent run", () => {
  it("REQ-056/S-5/AC-3 an override and an amendment by user are refused under FX_AGENT_RUN and write no state", async () => {
    await withStoryRepo(async (repo) => {
      await failingBuild(repo);
      const story = await readFile(join(repo.root, STORY), "utf8");
      const amended = story.replace("Double and half.\n", "Double and half. Halving rounds down.\n");
      expect(amended).not.toBe(story);
      await writeFile(join(repo.root, STORY), amended);
      const before = await stateFiles(repo.root);

      for (const args of [
        ["gate", "override", "build", TARGET, "--reason", REASON, "--cause", "test"],
        ["spec", "amend", TARGET, "--reason", "AC-1 held before any code"],
      ]) {
        const result = await fx(args, repo.root, { FX_ACTOR: "user", FX_AGENT_RUN: "1" });
        const label = `${args.join(" ")}\n${result.stdout}${result.stderr}`;
        expect.soft(result.code, label).toBe(1);
        expect.soft(result.stdout + result.stderr, label).toContain("ACTOR_AGENT_RUN");
      }

      expect(await stateFiles(repo.root)).toEqual(before);
    });
  });
});
