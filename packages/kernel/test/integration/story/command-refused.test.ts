import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { redLint, redTypeCheck } from "../../../src/loop/red.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { runStoryTests, storyTestPaths } from "../../../src/loop/story-tests.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  RED_TEST,
  RED_TEST_FILE,
  redDone,
  STEPS,
  TARGET,
  withoutTestChecks,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const INTEGRATION = "fx/REQ-010/integration";
const TEST_REFUSED = "the unit test command was refused (exit 126): ";

/** Runs vitest, which writes its report, then ends with 126: always (`1`), or once the source file exists (`code`). */
const RUNNER = [
  "#!/bin/sh",
  'pnpm vitest run "$@"',
  "code=$?",
  'if [ "$LC_FX_REFUSE" = 1 ]; then exit 126; fi',
  `if [ "$LC_FX_REFUSE" = code ] && [ -e ${MATH_FILE} ]; then exit 126; fi`,
  "exit $code",
  "",
].join("\n");
const REFUSE = { LC_FX_REFUSE: "1" };
const REFUSE_ON_CODE = { LC_FX_REFUSE: "code" };

const FIX_TEST_FILE = "packages/kernel/test/unit/math-fix.test.ts";

/** Names AC-1 and fails on MATH_GOOD: double rounds to an integer only after the fix. */
const FAILING_FIX_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles to a whole number", () => { expect(double(1.25)).toBe(3); });',
  "",
].join("\n");
const MATH_FIXED = "export function double(n: number): number { return Math.round(n * 2); }\nexport function half(n: number): number { return n / 2; }\n";

/** Fails on MATH_GOOD; ends with 126 instead when its switch is on. */
const PROOF = `if [ -n "$LC_FX_REFUSE_PROOF" ]; then exit 126; fi; grep -q Math.round ${MATH_FILE}`;
const REFUSE_PROOF = { LC_FX_REFUSE_PROOF: "1" };
const PROOF_REFUSED = `the proof of "Double is not a whole number" was refused (exit 126): ${PROOF}`;

interface Problem {
  readonly code: string;
  readonly message: string;
}

async function files(runner = RUNNER): Promise<Record<string, string>> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
  const changed = profile.replace(/^(\s*unit:\s*).*$/m, '$1{ command: "sh run.sh {files}" }');
  if (!changed.includes("sh run.sh {files}")) throw new Error("the profile has no unit runner line");
  return { ".factory/profiles/node-ts.yaml": changed, "run.sh": runner };
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

async function stepNames(repo: StoryRepo): Promise<unknown[]> {
  return (await targetSteps(repo)).map((record) => record["step"]);
}

function problemsOf(record: Record<string, unknown> | undefined): Problem[] {
  return (record?.["problems"] ?? []) as Problem[];
}

async function subject(repo: StoryRepo): Promise<string> {
  return git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root);
}

/** A green story whose recorded review holds one `fix` finding. */
async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = {
    title: "Double is not a whole number",
    severity: "high",
    criterion: `${TARGET}/AC-1`,
    proof: { command: PROOF, output: "expected 3, got 2.5" },
    class: "fix",
  };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

function restore(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

describe("REQ-054/S-1 the red step", () => {
  it("REQ-054/S-1/AC-2 refuses a test run that ends with 126, and commits the red when the same runner does not refuse", async () => {
    const project = await files();
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, { ...fake.env, ...REFUSE });
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("TEST_RUN_REFUSED");
      expect(output).toContain(TEST_REFUSED);
      expect(await subject(repo)).toBe("initial");
      expect(await stepNames(repo)).not.toContain("red");
      const problems = problemsOf((await targetSteps(repo)).at(-1));
      expect(problems.map((problem) => problem.code)).toEqual(["TEST_RUN_REFUSED"]);
    }, project);
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      expect(await subject(repo)).toBe(`test(${TARGET}): red`);
      expect(await stepNames(repo)).toContain("red");
    }, project);
  });

  it("REQ-054/S-1/AC-2 a refused run gives no result and one problem with at most 2000 characters of output", async () => {
    // Imports no missing file, so the report holds its failed test.
    const loadedTest = `import { expect, it } from "vitest";\nit("${TARGET}/AC-1 doubles", () => { expect(1).toBe(2); });\n`;
    // The report is written, then the command prints 3000 characters and ends with 126.
    const noisy = ["#!/bin/sh", 'pnpm vitest run "$@" >/dev/null 2>&1', "printf '%03000d\\n' 0", "exit 126", ""].join("\n");
    await withStoryRepo(async (repo) => {
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
      await mkdir(dirname(join(worktree, RED_TEST_FILE)), { recursive: true });
      await writeFile(join(worktree, RED_TEST_FILE), loadedTest);
      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error(JSON.stringify(context));
      const run = (await runStoryTests(context, worktree, await storyTestPaths(context, worktree))) as unknown as {
        readonly results: readonly { readonly tests: readonly unknown[] }[];
        readonly refused: readonly unknown[];
      };
      expect(run.results.flatMap((result) => result.tests)).toEqual([]);
      expect(run.refused).toEqual([{ code: "TEST_RUN_REFUSED", message: TEST_REFUSED + "0".repeat(2000), line: 1 }]);
    }, await files(noisy));
  });
});

describe("REQ-054/S-1 the green step", () => {
  it("REQ-054/S-1/AC-3 refuses passing tests whose command ends with 126 once the developer's code is there", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, { ...fake.env, ...REFUSE_ON_CODE });
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect((await fake.prompts()).length).toBeGreaterThan(0);
      expect(await subject(repo)).toBe(`test(${TARGET}): red`);
      expect(await stepNames(repo)).not.toContain("green");
      const problems = problemsOf((await targetSteps(repo)).at(-1));
      expect(problems.map((problem) => problem.code)).toContain("TEST_RUN_REFUSED");
      expect(problems.map((problem) => problem.message)).toContain("story tests fails");
    }, await files());
  });

  it("REQ-054/S-1/AC-3 starts no agent when the run before the first developer run is refused", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, { ...fake.env, ...REFUSE });
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("TEST_RUN_REFUSED");
      expect(await fake.prompts()).toEqual([]);
      expect(await subject(repo)).toBe(`test(${TARGET}): red`);
      expect(await stepNames(repo)).not.toContain("green");
    }, await files());
  });
});

describe("REQ-054/S-1 the fix rounds", () => {
  it("REQ-054/S-1/AC-4 a refused baseline ends the fix round before the test author runs", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const before = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [FIX_TEST_FILE]: FAILING_FIX_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, { ...fake.env, ...REFUSE });
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("TEST_RUN_REFUSED");
      expect(await fake.prompts()).toEqual([]);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
      expect(await stepNames(repo)).not.toContain("review_red");
    }, await files());
  });

  it("REQ-054/S-1/AC-4 a refused proof takes the round's commit back, and stops a resumed round before the developer", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const before = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [
        { write: { [FIX_TEST_FILE]: FAILING_FIX_TEST } },
        { write: { [FIX_TEST_FILE]: `${FAILING_FIX_TEST}// again\n` } },
      ]);
      const result = await fx(["story", "fix", TARGET], repo.root, { ...fake.env, ...REFUSE_PROOF });
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("PROOF_REFUSED");
      expect(output).toContain(PROOF_REFUSED);
      expect((await fake.prompts()).length).toBeGreaterThan(0);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
      expect(await stepNames(repo)).not.toContain("review_red");
    });
    // a round whose developer got stuck is resumed: its proofs are replayed first
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const stuck = await fakeClaude(join(repo.root, "..", "fake-stuck"), [{ write: { [FIX_TEST_FILE]: FAILING_FIX_TEST } }, {}]);
      const first = await fx(["story", "fix", TARGET], repo.root, stuck.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      expect(await stepNames(repo)).toContain("review_red");
      const retry = await fx(["story", "retry", TARGET, "--reason", "developer killed", "--cause", "environment"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const fake = await fakeClaude(join(repo.root, "..", "fake-resume"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const resumed = await fx(["story", "fix", TARGET], repo.root, { ...fake.env, ...REFUSE_PROOF });
      const output = resumed.stdout + resumed.stderr;
      expect(resumed.code, output).toBe(1);
      expect(output).toContain("PROOF_REFUSED");
      expect(await fake.prompts()).toEqual([]);
      expect(await git(["log", "-1", "--format=%s"], worktree)).toBe(`test(${TARGET}): review`);
    });
  });

  it("REQ-054/S-1/AC-4 a refused run before the developer of an acceptance fix starts no agent and keeps the round", async () => {
    await withStoryRepo(async (repo) => {
      const build = join(repo.root, "..", "build");
      await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
      for (const [path, text] of Object.entries({ [MATH_FILE]: MATH_GOOD, [RED_TEST_FILE]: RED_TEST })) {
        await mkdir(dirname(join(build, path)), { recursive: true });
        await writeFile(join(build, path), text);
      }
      await git(["add", "-A"], build);
      await git(["commit", "-q", "-m", "land(REQ-010)"], build);
      await git(["worktree", "remove", "--force", build], repo.root);
      const head = await git(["rev-parse", INTEGRATION], repo.root);
      for (const target of [TARGET, "REQ-010/S-2"]) await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "landed" });
      await appendLine(repo.root, STEPS, {
        at: "2026-12-07T11:00:00.000Z",
        level: "L0",
        target: "REQ-010",
        step: "request_checked",
        head,
        result: "fail",
        checks: [{ name: "unit tests", ok: false }],
        attributed: { [TARGET]: [`${TARGET}/AC-1 doubles`] },
        unattributed: [],
      });
      const fake = await fakeClaude(join(repo.root, "..", "fake-dev"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["request", "fix", "REQ-010"], repo.root, { ...fake.env, ...REFUSE });
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("TEST_RUN_REFUSED");
      expect(output).not.toContain("FIX_NOTHING");
      expect(await fake.prompts()).toEqual([]);
      expect(await stepNames(repo)).not.toContain("acceptance_fix");
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(head);
    }, await files());
  });
});

describe("REQ-054/S-1 the review, the linter and the type check", () => {
  it("REQ-054/S-1/AC-5 a finding whose proof is refused is not recorded: the reviewer runs again, then the review fails", async () => {
    const review = [
      "format: 1",
      "findings:",
      "  - title: Half of an odd number is wrong",
      "    severity: high",
      `    criterion: ${TARGET}/AC-1`,
      "    proof:",
      '      command: "echo blocked; exit 126"',
      "      output: it fails",
      "",
    ].join("\n");
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { ".fx/review.yaml": review } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("PROOF_REFUSED");
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).not.toContain("PROOF_REFUSED");
      expect(prompts[1]).toContain("PROOF_REFUSED");
      const last = (await targetSteps(repo)).at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "review_failed" });
      const problems = problemsOf(last);
      expect(problems.map((problem) => problem.code)).toEqual(["PROOF_REFUSED"]);
      expect(problems[0]?.message.trimEnd()).toBe('the proof of "Half of an odd number is wrong" was refused (exit 126): echo blocked; exit 126\nblocked');
      expect(await stepNames(repo)).not.toContain("review");
    });
  });

  it("REQ-054/S-1/AC-5 a clean lint report and diagnostics of other files do not hide a refused linter and type check", async () => {
    const tools = await realpath(await mkdtemp(join(tmpdir(), "fx-pnpm-")));
    const savedPath = process.env["PATH"];
    const fakePnpm = [
      "#!/bin/sh",
      'case "$*" in',
      '  "exec eslint"*)',
      "    report=",
      "    while [ $# -gt 0 ]; do",
      '      case "$1" in --output-file) report="$2" ;; --output-file=*) report="${1#--output-file=}" ;; esac',
      "      shift",
      "    done",
      '    if printf "[]" > "$report"; then echo "linter blocked"; else echo "no report written"; fi',
      "    ;;",
      "  \"exec tsc\"*) echo \"packages/kernel/test/unit/other.test.ts(1,1): error TS2304: Cannot find name 'missing'.\" ;;",
      "esac",
      "exit 126",
      "",
    ].join("\n");
    const project = {
      "eslint.config.js": "export default [];\n",
      "packages/kernel/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src", "test"] }),
    };
    try {
      await withStoryRepo(async (repo) => {
        const start = await fx(["story", "start", TARGET], repo.root);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
        await mkdir(dirname(join(worktree, RED_TEST_FILE)), { recursive: true });
        await writeFile(join(worktree, RED_TEST_FILE), RED_TEST);
        await writeFile(join(tools, "pnpm"), fakePnpm, { mode: 0o755 });
        process.env["PATH"] = `${tools}${delimiter}${savedPath ?? ""}`;
        const context = await openStory(repo.root, TARGET);
        if (Array.isArray(context)) throw new Error(JSON.stringify(context));
        const testDir = "packages/kernel/test";
        const lint = await redLint(worktree, [RED_TEST_FILE], testDir, repo.root);
        const types = await redTypeCheck(context, [RED_TEST_FILE], testDir);
        expect([lint.map((problem) => problem.code), types.map((problem) => problem.code)]).toEqual([["RED_LINT"], ["RED_TYPECHECK"]]);
        expect(lint[0]?.message).toContain("linter blocked");
      }, project);
    } finally {
      restore("PATH", savedPath);
      await rm(tools, { recursive: true, force: true });
    }
  });
});
