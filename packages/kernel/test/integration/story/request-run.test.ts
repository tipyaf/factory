import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, RED_TEST, RED_TEST_FILE, STEPS, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const S2_STORY = `${REQ}/stories/S-2.md`;

const SQUARE_TEST_FILE = "packages/kernel/test/unit/square.test.ts";
const SQUARE_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });',
  "",
].join("\n");
const SQUARE_FILE = "packages/kernel/src/square.ts";
const SQUARE_GOOD = "export function square(n: number): number { return n * n; }\n";

function indexOf(steps: readonly Record<string, unknown>[], target: string, step: string): number {
  return steps.findIndex((record) => record["target"] === target && record["step"] === step);
}

describe("REQ-022/S-1 fx request run", () => {
  it("REQ-022/S-1/AC-3 lands the stories of the request in dependency order", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [SQUARE_TEST_FILE]: SQUARE_TEST } },
        { write: { [SQUARE_FILE]: SQUARE_GOOD } },
      ]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("request REQ-010: 2 stories landed");
      const steps = await jsonLines(repo.root, STEPS);
      const landed = indexOf(steps, "REQ-010/S-1", "landed");
      const started = indexOf(steps, "REQ-010/S-2", "started");
      expect(landed).toBeGreaterThanOrEqual(0);
      expect(started).toBeGreaterThan(landed);
    });
  });

  it("REQ-022/S-1/AC-3 an order problem is printed and exits with 1 before any story runs", async () => {
    await withStoryRepo(async (repo) => {
      const s2 = String(PROJECT_FILES[S2_STORY]).replace("depends_on: [S-1]", "depends_on: [S-1, S-9]");
      await writeFile(join(repo.root, S2_STORY), s2);
      await git(["commit", "-q", "-am", "S-2 depends on S-9"], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("DEPENDENCY_UNKNOWN");
      expect(await fake.calls()).toEqual([]);
      expect(await jsonLines(repo.root, STEPS)).toEqual([]);
    });
  });

  it("REQ-022/S-1/AC-4 stops at the first story that does not land", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{}]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).not.toContain("stories landed");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: "REQ-010/S-1" });
      expect(steps.filter((record) => record["target"] === "REQ-010/S-2")).toEqual([]);
    });
  });
});

const S2 = PROJECT_FILES[S2_STORY] ?? "";
const CUBE_TEST = SQUARE_TEST.replaceAll("square", "cube").replace("S-2", "S-3").replace("toBe(9)", "toBe(27)");
const CUBE_GOOD = "export function cube(n: number): number { return n * n * n; }\n";

/** REQ-010 with a third story that depends on nothing, and an output limit of about 52 kB per run. */
const LIMITED_FILES = {
  ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}runner: { output_mb: 0.05 }\n`,
  [`${REQ}/request.md`]: (PROJECT_FILES[`${REQ}/request.md`] ?? "").replace("- S-2 — Square", "- S-2 — Square\n- S-3 — Cube"),
  [`${REQ}/stories/S-3.md`]: S2.replace("depends_on: [S-1]\n", "").replace("id: S-2", "id: S-3").replace("title: Square", "title: Cube").replace("Square.", "Cube.").replace("square.ts", "cube.ts"),
  [`${REQ}/checklists/specs-S-3.yaml`]: (PROJECT_FILES[`${REQ}/checklists/specs-S-2.yaml`] ?? "").replaceAll("S-2", "S-3"),
};

const TOO_LOUD: FakeRun = { stream: [{ line: "x".repeat(60_000) }], linger: 2000 };
const CUBE_RUNS: readonly FakeRun[] = [{ write: { "packages/kernel/test/unit/cube.test.ts": CUBE_TEST } }, { write: { "packages/kernel/src/cube.ts": CUBE_GOOD } }];

/** A dispute the stopped developer wrote: it is not the word of the run that resumes the step. */
const STALE_DISPUTE = [
  "format: 1",
  `test: ${RED_TEST_FILE}`,
  'title: "REQ-010/S-1/AC-1 doubles"',
  "criterion: REQ-010/S-1/AC-1",
  "claim: The test is wrong.",
  "evidence: It asks for 4.",
  "",
].join("\n");

const STOPPED_LINE = "stopped at a limit: REQ-010/S-1 RUN_OUTPUT_LIMIT";
const SKIPPED_LINE = "not started: REQ-010/S-2, it depends on REQ-010/S-1";

async function withLimitedRequest(fn: (repo: StoryRepo) => Promise<void>): Promise<void> {
  await withStoryRepo(async (repo) => {
    const gate = await fx(["gate", "specs", "REQ-010/S-3"], repo.root);
    expect(gate.code, gate.stdout + gate.stderr).toBe(0);
    await git(["add", "-A"], repo.root);
    await git(["commit", "-q", "-m", "gate S-3"], repo.root);
    await fn(repo);
  }, LIMITED_FILES);
}

describe("REQ-061/S-1 fx request run after a stop at a limit", () => {
  it("REQ-061/S-1/AC-5 lands the independent story, names the others, and a new run lands them", async () => {
    await withLimitedRequest(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        TOO_LOUD,
        ...CUBE_RUNS,
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [SQUARE_TEST_FILE]: SQUARE_TEST } },
        { write: { [SQUARE_FILE]: SQUARE_GOOD } },
      ]);
      const first = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      expect(first.stdout.trimEnd().split("\n").slice(-2)).toEqual([STOPPED_LINE, SKIPPED_LINE]);
      const steps = await jsonLines(repo.root, STEPS);
      expect(indexOf(steps, "REQ-010/S-3", "landed")).toBeGreaterThanOrEqual(0);
      expect(steps.filter((record) => record["target"] === "REQ-010/S-2" || record["step"] === "defect")).toEqual([]);

      const second = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      expect(second.stdout).not.toContain("stopped at a limit");
      const after = await jsonLines(repo.root, STEPS);
      for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) expect(indexOf(after, target, "landed")).toBeGreaterThanOrEqual(0);
    });

    // The same when the developer is the one stopped, after it wrote a dispute file.
    await withLimitedRequest(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { ...TOO_LOUD, write: { ".fx/dispute.yaml": STALE_DISPUTE } },
        ...CUBE_RUNS,
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [SQUARE_TEST_FILE]: SQUARE_TEST } },
        { write: { [SQUARE_FILE]: SQUARE_GOOD } },
      ]);
      const first = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      expect(first.stdout.trimEnd().split("\n").slice(-2)).toEqual([STOPPED_LINE, SKIPPED_LINE]);

      const second = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.filter((record) => record["step"] === "dispute" || record["step"] === "defect")).toEqual([]);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) expect(indexOf(steps, target, "landed")).toBeGreaterThanOrEqual(0);
    });
  });

  it("REQ-061/S-1/AC-5 gives the stopped and skipped stories with --json", async () => {
    await withLimitedRequest(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [TOO_LOUD, ...CUBE_RUNS]);
      const result = await fx(["request", "run", "REQ-010", "--json"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const report = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(report["stopped"]).toEqual([{ target: "REQ-010/S-1", code: "RUN_OUTPUT_LIMIT" }]);
      expect(report["skipped"]).toEqual([{ target: "REQ-010/S-2", after: "REQ-010/S-1" }]);
    });
  });

  it("REQ-061/S-1/AC-5 another failure after the stop ends the command and both lines are still printed", async () => {
    await withLimitedRequest(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [TOO_LOUD, {}]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const lines = result.stdout.split("\n");
      expect(lines).toContain(STOPPED_LINE);
      expect(lines).toContain(SKIPPED_LINE);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: "REQ-010/S-3" });
    });
  });
});
