import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withoutTestChecks, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const GOOD: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };
const HALF = "export function half(n: number): number { return n / 2; }";
/** Every test passes, but `double` prints a long text and leaves a promise that rejects with no handler. */
const LATE_REJECTION: FakeRun = {
  write: {
    [MATH_FILE]: [
      "export function double(n: number): number {",
      '  console.log("x".repeat(13_000));',
      '  void Promise.reject(new Error(["the cache", "did not close"].join(" ")));',
      "  return n * 2;",
      "}",
      HALF,
      "",
    ].join("\n"),
  },
};
const REJECTION = "the cache did not close";

/** The red test of the story, whose `afterAll` calls the code under test. */
const TEARDOWN_TEST = RED_TEST.replace("{ expect, it }", "{ afterAll, expect, it }").replace("{ double, half }", "{ close, double, half }") + "afterAll(() => { close(); });\n";
const CLOSES: FakeRun = { write: { [MATH_FILE]: `${MATH_GOOD}export function close(): void { return; }\n` } };
const CLOSE_THROWS: FakeRun = { write: { [MATH_FILE]: `${MATH_GOOD}export function close(): void { throw new Error(["the pool", "is still open"].join(" ")); }\n` } };

const STRICT_CONFIGS = {
  "vitest.config.ts":
    'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["packages/*/test/unit/**/*.test.ts"], passWithNoTests: true, coverage: { enabled: true, thresholds: { 100: true } } } });\n',
  "vitest.integration.config.ts":
    'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ["packages/*/test/integration/**/*.test.ts"] } });\n',
};

const PROFILE = ".factory/profiles/node-ts.yaml";

/** The stack profile of the project, whose unit runner turns coverage on with its own flag. */
async function coverageFlagProfile(): Promise<string> {
  const own = withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8"));
  const profile = own.replace('"pnpm vitest run {files}"', '"pnpm vitest run --coverage.enabled=true {files}"');
  expect(profile).not.toBe(own);
  return profile;
}

interface Green {
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
}

/** Makes the red commit with `test`, then runs the green step with the developer's `runs`. */
async function green(repo: StoryRepo, runs: readonly FakeRun[], test = RED_TEST): Promise<Green> {
  const author = await fakeClaude(join(repo.root, "..", "fake-red"), [{ write: { [RED_TEST_FILE]: test } }]);
  for (const step of ["start", "red"]) {
    const before = await fx(["story", step, TARGET], repo.root, author.env);
    expect(before.code, `${step}: ${before.stdout}${before.stderr}`).toBe(0);
  }
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), runs);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  return { code: result.code, stdout: result.stdout + result.stderr, prompts: await fake.prompts(), steps: await jsonLines(repo.root, STEPS) };
}

async function expectGreen(repo: StoryRepo, result: Green, developerRuns: number): Promise<void> {
  expect(result.code, result.stdout).toBe(0);
  expect(result.prompts).toHaveLength(developerRuns);
  expect(result.steps.at(-1)).toMatchObject({ step: "green", target: TARGET });
  expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("feat(REQ-010/S-1): green");
}

/** The text of `prompt` from the first `code` on; empty when it holds none. */
function fromCode(prompt: string | undefined, code: string): string {
  const at = prompt?.indexOf(code) ?? -1;
  return at === -1 ? "" : (prompt ?? "").slice(at);
}

describe("REQ-064/S-1 the green step and the verdict on a test run", () => {
  it("REQ-064/S-1/AC-4 a rejection with no handler is refused although every test passes, and its message reaches the next prompt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [LATE_REJECTION, GOOD]);
      await expectGreen(repo, result, 2);
      expect(result.prompts[0]).not.toContain("TEST_RUN_FAILED");
      expect(fromCode(result.prompts[1], "TEST_RUN_FAILED")).toContain(REJECTION);
    });
  });

  it("REQ-064/S-1/AC-4 a teardown that fails in the code under test is refused although every test passes", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [CLOSE_THROWS, CLOSES], TEARDOWN_TEST);
      await expectGreen(repo, result, 2);
      expect(fromCode(result.prompts[1], `TEST_FILE_FAILED ${RED_TEST_FILE}`)).toContain("the pool is still open");
    });
  });

  it("REQ-064/S-1/AC-5 a coverage threshold and a runner that no file matches leave the story green at the first run", async () => {
    await withStoryRepo(async (repo) => {
      await expectGreen(repo, await green(repo, [GOOD]), 1);
    }, STRICT_CONFIGS);
  });

  it("REQ-064/S-1/AC-5 a unit runner that turns coverage on with --coverage.enabled=true leaves the story green at the first run", async () => {
    await withStoryRepo(async (repo) => {
      await expectGreen(repo, await green(repo, [GOOD]), 1);
    }, { [PROFILE]: await coverageFlagProfile() });
  });
});
