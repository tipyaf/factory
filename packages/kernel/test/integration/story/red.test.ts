import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { openStory } from "../../../src/loop/story-context.ts";
import { runStoryTests } from "../../../src/loop/story-tests.ts";
import { fakeClaude, fx, git, jsonLines, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withoutTestChecks, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";
import { commitHostTest, expectHostTestAt, expectTestsRecord, testFilesAt } from "../../support/tests-record.ts";

const TEST_FILE = "packages/kernel/test/unit/math.test.ts";

function testFile(lines: readonly string[], imports = 'import { double, half } from "../../src/math.ts";'): string {
  return ['import { expect, it } from "vitest";', imports, ...lines, ""].join("\n");
}

const AC1 = 'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });';
const AC2 = 'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });';
const GOOD: FakeRun = { write: { [TEST_FILE]: testFile([AC1, AC2]) } };

interface Red {
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
  readonly worktree: string;
}

async function red(repo: StoryRepo, runs: readonly FakeRun[]): Promise<Red> {
  const fake = await fakeClaude(join(repo.root, "..", "fake"), runs);
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], repo.root, fake.env);
  return { code: result.code, stdout: result.stdout + result.stderr, prompts: await fake.prompts(), worktree: join(repo.worktrees, "REQ-010-S-1") };
}

describe("REQ-004/S-3 red step and red gate", () => {
  it("REQ-004/S-3/AC-1 a good red is committed and recorded", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [GOOD]);
      expect(result.code, result.stdout).toBe(0);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
      expect(await git(["show", "--name-only", "--format=", "fx/REQ-010/S-1"], repo.root)).toBe(TEST_FILE);
      expect(await git(["status", "--porcelain"], result.worktree)).toBe("");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.map((record) => record["step"])).toEqual(["started", "committing", "red"]);
      const tip = await git(["rev-parse", "fx/REQ-010/S-1"], repo.root);
      expect(Object.keys(await testFilesAt(repo.root, tip)).sort()).toEqual(["packages/kernel/test/support/helper.ts", TEST_FILE]);
      await expectTestsRecord(repo.root, steps[2], tip);
      expect(result.prompts).toHaveLength(1);
      expect(result.prompts[0]).toContain("### AC-2 — Halves");
      expect(result.prompts[0]).toContain("Every test names the full ID of the AC it proves.");
      expect(result.prompts[0]).toContain("packages/kernel/test/support/helper.ts");
    });
  });

  it("REQ-004/S-3/AC-2 touching code fails the red gate", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { ...GOOD.write, "packages/kernel/src/index.ts": "export const name = 2;\n" } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("RED_TOUCHED_CODE packages/kernel/src/index.ts");
      // The second try starts from a clean worktree: what was there, a person's file too, is in a copy.
      const kept = await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1-step/"], repo.root);
      expect(result.stdout).toContain(`git show --stat ${kept}\n`);
      expect(await git(["show", `${kept}:packages/kernel/src/index.ts`], repo.root)).toBe("export const name = 2;");
    });
  });

  it("REQ-004/S-3/AC-3 every AC must be covered", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [TEST_FILE]: testFile([AC1]) } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/RED_AC_UNCOVERED .*REQ-010\/S-1\/AC-2/);
      expect(result.stdout).not.toMatch(/RED_AC_UNCOVERED .*REQ-010\/S-1\/AC-1\b/);
    });
  });

  it("REQ-004/S-3/AC-4 a test that already passes is not red", async () => {
    await withStoryRepo(async (repo) => {
      const passing = 'it("REQ-010/S-1/AC-1 already true", () => { expect(1).toBe(1); });';
      const failing = 'it("REQ-010/S-1/AC-2 not yet", () => { expect(1).toBe(2); });';
      const result = await red(repo, [{ write: { [TEST_FILE]: testFile([passing, failing], "") } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("RED_NOT_FAILING");
      expect(result.stdout).toContain("REQ-010/S-1/AC-1 already true");
      expect(result.stdout).not.toMatch(/RED_NOT_FAILING .*AC-2/);
    });
  });

  it("REQ-004/S-3/AC-5 one retry with the problems, then a defect", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [TEST_FILE]: testFile([AC1]) } }]);
      expect(result.code).toBe(1);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("RED_AC_UNCOVERED");
      expect(result.prompts[0]).not.toContain("RED_AC_UNCOVERED");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "red")).toBe(false);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("initial");
    });
  });

  it("REQ-004/S-3/AC-6 a missing predicted module is a valid red, another missing module is not", async () => {
    await withStoryRepo(async (repo) => {
      const predicted = await red(repo, [GOOD]);
      expect(predicted.stdout).not.toContain("RED_LOAD_ERROR");
      expect(predicted.code).toBe(0);
    });
    await withStoryRepo(async (repo) => {
      const other = testFile([AC1, AC2], 'import { double, half } from "../../src/other.ts";');
      const result = await red(repo, [{ write: { [TEST_FILE]: other } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(`RED_LOAD_ERROR ${TEST_FILE}`);
    });
  });
});

describe("REQ-056/S-2 the red record", () => {
  it("REQ-056/S-2/AC-1 holds one fingerprint of the test files without the host test, and the red commit", async () => {
    await withStoryRepo(async (repo) => {
      const support = "packages/kernel/test/support/numbers.ts";
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      await commitHostTest(join(repo.worktrees, "REQ-010-S-1"));
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { ...GOOD.write, [support]: "export const two = 2;\n" } }]);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const tip = await git(["rev-parse", "fx/REQ-010/S-1"], repo.root);
      expect(await git(["log", "-1", "--format=%s", tip], repo.root)).toBe(`test(${TARGET}): red`);
      await expectHostTestAt(repo.root, tip);
      expect(Object.keys(await testFilesAt(repo.root, tip))).toEqual(expect.arrayContaining([support, TEST_FILE]));
      const record = (await jsonLines(repo.root, STEPS)).find((row) => row["target"] === TARGET && row["step"] === "red");
      expect(record?.["story"]).toMatch(/^sha256:[0-9a-f]{64}$/);
      await expectTestsRecord(repo.root, record, tip);
    });
  });
});

describe("REQ-041/S-4 red step and it.each titles", () => {
  it("REQ-041/S-4/AC-3 a red whose only test of a criterion is an it.each test passes", async () => {
    await withStoryRepo(async (repo) => {
      const plain = 'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });';
      const each = 'it.each([[1]])("REQ-010/S-1/AC-1 doubles %i", () => { expect(double(2)).toBe(4); });';
      expect(RED_TEST).toContain(plain);
      const result = await red(repo, [{ write: { [RED_TEST_FILE]: RED_TEST.replace(plain, each) } }]);
      expect(result.code, result.stdout).toBe(0);
      const mine = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      expect(mine.at(-1)?.["step"]).toBe("red");
      expect(result.stdout).not.toContain("RED_AC_UNCOVERED");
    });
  });
});

/** The report path a runner is given, read into `$out`. */
const OUT = 'for arg in "$@"; do case "$arg" in --outputFile.json=*) out="${arg#*=}" ;; esac; done';
const CUT = '{"testResults": [';
const CUT_RUNNER = [OUT, `printf '%s' '${CUT}' > "$out"`, "exit 1", ""].join("\n");
/** Reports one failed test of the story's test file for each AC. */
const FAILED_RUNNER = [
  OUT,
  `printf '{"testResults":[{"name":"%s","status":"failed","assertionResults":[' "$(pwd -P)/${TEST_FILE}" > "$out"`,
  `printf '{"title":"${TARGET}/AC-1 doubles","status":"failed","failureMessages":["no"]},' >> "$out"`,
  `printf '{"title":"${TARGET}/AC-2 halves","status":"failed","failureMessages":["no"]}]}]}' >> "$out"`,
  "exit 1",
  "",
].join("\n");

/** The project files of a stack profile whose only runners are these shell scripts, by runner name. */
async function withRunners(scripts: Readonly<Record<string, string>>): Promise<Record<string, string>> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
  const runners = Object.keys(scripts).map((name) => `  ${name}: { command: "sh run-${name}.sh {files}" }\n`);
  const changed = profile.replace(/^runners:\n(?:[ ]+.*\n)+/m, () => `runners:\n${runners.join("")}`);
  if (changed === profile) throw new Error("the profile has no runners");
  return { ".factory/profiles/node-ts.yaml": changed, ...Object.fromEntries(Object.entries(scripts).map(([name, text]) => [`run-${name}.sh`, text])) };
}

describe("REQ-055/S-1 red step and a run that gives no result", () => {
  it("REQ-055/S-1/AC-3 a test command that writes no report makes no red commit", async () => {
    await withStoryRepo(async (repo) => {
      const before = await git(["rev-parse", "main"], repo.root);
      const result = await red(repo, [GOOD]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.stdout).toContain("RED_NO_RESULT");
      expect(await git(["rev-parse", "fx/REQ-010/S-1"], repo.root)).toBe(before);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.map((record) => record["step"])).not.toContain("red");
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: TARGET });
    }, await withRunners({ unit: "exit 1\n" }));
  });

  it("REQ-055/S-1/AC-4 a cut report is a red problem, not an internal error", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [GOOD]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.stdout).toContain("RED_NO_RESULT the report of the test command cannot be read: unit");
      const steps = await jsonLines(repo.root, STEPS);
      const refused = steps.filter((record) => record["step"] === "red_refused");
      const codes = refused.map((record) => (record["problems"] as { readonly code: string }[]).map((problem) => problem.code));
      expect(codes).toEqual([["RED_NO_RESULT"], ["RED_NO_RESULT"]]);
      expect(steps.map((record) => record["step"])).not.toContain("red");
    }, await withRunners({ unit: CUT_RUNNER, integration: FAILED_RUNNER }));
  });

  it("REQ-055/S-1/AC-5 the other callers still stop on a report that is not a JSON object, not on a missing one", async () => {
    // Copies report.txt of the worktree as its report; writes none when the file is not there.
    const copy = [OUT, 'if [ -f report.txt ]; then cat report.txt > "$out"; fi', "exit 1", ""].join("\n");
    await withStoryRepo(async (repo) => {
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
      await mkdir(dirname(join(worktree, TEST_FILE)), { recursive: true });
      await writeFile(join(worktree, TEST_FILE), testFile([AC1, AC2]));
      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error(JSON.stringify(context));
      for (const text of [CUT, "", "[]"]) {
        await writeFile(join(worktree, "report.txt"), text);
        await expect(runStoryTests(context, worktree, [TEST_FILE]), `report: ${text}`).rejects.toThrow(/\bunit\b/);
      }
      await rm(join(worktree, "report.txt"));
      const missing = await runStoryTests(context, worktree, [TEST_FILE]);
      expect(missing.results).toEqual([]);
      expect(missing.refused).toEqual([]);
    }, await withRunners({ unit: copy }));
  });

  it("REQ-055/S-1/AC-2 the red step refuses a report file it cannot read although another runner gave results", async () => {
    const locked = FAILED_RUNNER.replace("exit 1\n", 'chmod 000 "$out"\nexit 1\n');
    expect(locked).toContain("chmod 000");
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [GOOD]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.stdout).toContain("RED_NO_RESULT the report of the test command cannot be read: unit");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.map((record) => record["step"])).not.toContain("red");
    }, await withRunners({ unit: locked, integration: FAILED_RUNNER }));
  });

  it("REQ-055/S-1/AC-2 the other callers stop on a report that exists but cannot be read, whatever the read error", async () => {
    // EACCES for the unit runner, EISDIR for the integration runner.
    const locked = [OUT, `printf '{}' > "$out"`, 'chmod 000 "$out"', "exit 1", ""].join("\n");
    const folder = [OUT, 'mkdir "$out"', "exit 1", ""].join("\n");
    await withStoryRepo(async (repo) => {
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error(JSON.stringify(context));
      await expect(runStoryTests(context, worktree, [TEST_FILE])).rejects.toThrow("the report of the test command cannot be read: unit, integration");
    }, await withRunners({ unit: locked, integration: folder }));
  });
});

describe("REQ-063 a report of a wrong shape, by hand after S-1", () => {
  const WRONG = '{"testResults": {}}';

  it("REQ-063 the red step refuses it with its stable problem although another runner gave results", async () => {
    const wrong = [OUT, `printf '%s' '${WRONG}' > "$out"`, "exit 1", ""].join("\n");
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [GOOD]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.stdout).toContain("RED_NO_RESULT the report of the test command cannot be read: unit");
      const steps = await jsonLines(repo.root, STEPS);
      const refused = steps.filter((record) => record["step"] === "red_refused");
      const codes = refused.map((record) => (record["problems"] as { readonly code: string }[]).map((problem) => problem.code));
      expect(codes).toEqual([["RED_NO_RESULT"], ["RED_NO_RESULT"]]);
      expect(steps.map((record) => record["step"])).not.toContain("red");
    }, await withRunners({ unit: wrong, integration: FAILED_RUNNER }));
  });

  it("REQ-063 the other callers name the runner that wrote it", async () => {
    const copy = [OUT, 'cat report.txt > "$out"', "exit 1", ""].join("\n");
    await withStoryRepo(async (repo) => {
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error(JSON.stringify(context));
      const entry = JSON.stringify({ testResults: [{ name: join(worktree, TEST_FILE), status: "failed", assertionResults: {} }] });
      for (const text of [WRONG, entry]) {
        await writeFile(join(worktree, "report.txt"), text);
        await expect(runStoryTests(context, worktree, [TEST_FILE]), `report: ${text}`).rejects.toThrow("the report of the test command cannot be read: unit");
      }
    }, await withRunners({ unit: copy }));
  });
});
