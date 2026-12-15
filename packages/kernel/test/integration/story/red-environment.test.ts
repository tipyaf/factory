import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withoutTestChecks, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const RUNS = ".factory/state/runs.jsonl";

interface Red {
  readonly code: number;
  readonly output: string;
  readonly calls: Record<string, unknown>[];
  readonly steps: Record<string, unknown>[];
  readonly runs: Record<string, unknown>[];
}

async function red(repo: StoryRepo): Promise<Red> {
  const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], repo.root, fake.env);
  return {
    code: result.code,
    output: result.stdout + result.stderr,
    calls: await fake.calls(),
    steps: await jsonLines(repo.root, STEPS),
    runs: await jsonLines(repo.root, RUNS),
  };
}

async function profileWithUnitRunner(command: string): Promise<string> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
  return profile.replace(/^(\s*unit:\s*).*$/m, `$1{ command: "${command}" }`);
}

function withEngines(node: string): string {
  const manifest = JSON.parse(PROJECT_FILES["package.json"] ?? "{}") as Record<string, unknown>;
  return JSON.stringify({ ...manifest, engines: { node } }, null, 2);
}

describe("REQ-037/S-3 the red step checks the environment", () => {
  it("REQ-037/S-3/AC-2 a missing runner program stops the red step before the test author runs", async () => {
    const profile = await profileWithUnitRunner("missing-runner run {files}");
    expect(profile).toContain("missing-runner run {files}");
    await withStoryRepo(
      async (repo) => {
        const result = await red(repo);
        expect(result.code, result.output).toBe(1);
        expect(result.output).toContain("TOOLCHAIN_TOOL_MISSING");
        expect(result.output).toContain("missing-runner is not on the PATH");
        expect(result.calls).toEqual([]);
        expect(result.runs).toEqual([]);
        const last = result.steps.at(-1);
        expect(last?.["step"]).toBe("environment_refused");
        expect(last?.["target"]).toBe(TARGET);
        const problems = last?.["problems"] as { code: string; message: string }[];
        const missing = problems.filter((item) => item.code === "TOOLCHAIN_TOOL_MISSING");
        expect(missing).toHaveLength(1);
        expect(missing[0]?.message).toContain("missing-runner is not on the PATH");
        expect(result.steps.filter((record) => record["step"] === "defect")).toEqual([]);
      },
      { ".factory/profiles/node-ts.yaml": profile },
    );
  });

  it("REQ-037/S-3/AC-3 a project Node range the agent's node does not meet stops the red step", async () => {
    await withStoryRepo(
      async (repo) => {
        const result = await red(repo);
        expect(result.code, result.output).toBe(1);
        expect(result.output).toContain("TOOLCHAIN_NODE_VERSION");
        expect(result.output).toContain(">=99.0.0 <100");
        expect(result.calls).toEqual([]);
        expect(result.steps.at(-1)?.["step"]).toBe("environment_refused");
      },
      { "package.json": withEngines(">=99.0.0 <100") },
    );
  });
});
