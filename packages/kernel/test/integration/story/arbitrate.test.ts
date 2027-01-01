import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import { put } from "../../support/schedule-state.ts";
import {
  appendLine,
  CUT,
  fakeClaude,
  fx,
  git,
  jsonLines,
  redDone,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { commitHostTest, commitWithSubject, expectHostTestAt, expectTestsRecord } from "../../support/tests-record.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const RULING_FILE = ".fx/ruling.yaml";
const AT = "2026-12-07T10:00:00.000Z";

const DISPUTE = {
  at: AT,
  level: "L0",
  target: TARGET,
  step: "dispute",
  n: 1,
  test: RED_TEST_FILE,
  title: "REQ-010/S-1/AC-1 doubles",
  criterion: "REQ-010/S-1/AC-1",
  claim: "The AC asks for a double; the test expects a triple.",
  evidence: "expected 4 to be 6",
};

/** The disputed test, edited and still failing: `math.ts` does not exist yet. */
const EDITED_TEST = RED_TEST.replace("expect(double(2)).toBe(4)", "expect(double(3)).toBe(6)");

function ruling(verdict: "accepted" | "rejected", reason: string): string {
  return ["format: 1", `verdict: ${verdict}`, `reason: ${JSON.stringify(reason)}`, ""].join("\n");
}

interface Arbitrate {
  readonly worktree: string;
  readonly code: number;
  readonly output: string;
  readonly prompts: string[];
  readonly before: string;
  readonly steps: Record<string, unknown>[];
}

async function arbitrate(repo: StoryRepo, runs: readonly FakeRun[], records: readonly Record<string, unknown>[] = [DISPUTE], left: Readonly<Record<string, string>> = {}): Promise<Arbitrate> {
  const worktree = await redDone(repo);
  for (const [path, text] of Object.entries(left)) await put(worktree, path, text);
  for (const record of records) await appendLine(repo.root, STEPS, record);
  const before = await git(["rev-parse", STORY_BRANCH], repo.root);
  const fake = await fakeClaude(join(repo.root, "..", "fake-arbitrate"), runs);
  const result = await fx(["story", "arbitrate", TARGET], repo.root, fake.env);
  return { worktree, code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts(), before, steps: await jsonLines(repo.root, STEPS) };
}

function ofStep(steps: readonly Record<string, unknown>[], step: string): Record<string, unknown>[] {
  return steps.filter((record) => record["target"] === TARGET && record["step"] === step);
}

function fingerprintOf(record: Readonly<Record<string, unknown>> | undefined): unknown {
  return (record?.["tests"] as Record<string, unknown> | undefined)?.["fingerprint"];
}

describe("REQ-009/S-5 fx story arbitrate", () => {
  it("REQ-009/S-5/AC-3 an accepted dispute commits the fixed test and records its new fingerprint", async () => {
    await withStoryRepo(async (repo) => {
      const result = await arbitrate(repo, [{ write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted", "The AC asks for a double.") } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(1);
      expect(result.prompts[0]).toContain(DISPUTE.claim);
      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe(`test(${TARGET}): dispute 1`);
      expect(await git(["show", `${STORY_BRANCH}:${RED_TEST_FILE}`], repo.root)).toBe(EDITED_TEST.trim());
      const rulings = ofStep(result.steps, "ruling");
      expect(rulings).toHaveLength(1);
      expect(rulings[0]).toMatchObject({ n: 1, verdict: "accepted", reason: "The AC asks for a double." });
      expect(typeof fingerprintOf(rulings[0])).toBe("string");
      expect(fingerprintOf(rulings[0])).not.toEqual(fingerprintOf(ofStep(result.steps, "red").at(-1)));
      expect(await exists(join(result.worktree, RULING_FILE))).toBe(false);
    });
  });

  it("REQ-009/S-5/AC-3 without an open dispute it stops with DISPUTE_NONE and runs no agent", async () => {
    await withStoryRepo(async (repo) => {
      const closed = { at: AT, level: "L0", target: TARGET, step: "ruling", n: 1, verdict: "rejected", reason: "The test matches the AC." };
      const result = await arbitrate(repo, [{ write: { [RULING_FILE]: ruling("rejected", "No.") } }], [DISPUTE, closed]);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("DISPUTE_NONE");
      expect(result.prompts).toEqual([]);
      expect(ofStep(result.steps, "ruling")).toHaveLength(1);
      expect(await git(["rev-parse", STORY_BRANCH], repo.root)).toBe(result.before);
    });
  });

  it("REQ-009/S-5/AC-4 a rejected dispute records the ruling and adds no commit", async () => {
    await withStoryRepo(async (repo) => {
      const result = await arbitrate(repo, [{ write: { [RULING_FILE]: ruling("rejected", "The test matches the AC.") } }]);
      expect(result.code, result.output).toBe(0);
      const rulings = ofStep(result.steps, "ruling");
      expect(rulings).toHaveLength(1);
      expect(rulings[0]).toMatchObject({ n: 1, verdict: "rejected", reason: "The test matches the AC." });
      expect(rulings[0]).not.toHaveProperty("tests");
      expect(rulings[0]).not.toHaveProperty("fingerprints");
      expect(await git(["rev-parse", STORY_BRANCH], repo.root)).toBe(result.before);
      expect(await git(["status", "--porcelain", "--untracked-files=all"], result.worktree)).toBe("");
    });
  });

  it("REQ-009/S-5/AC-4 a rejection that edits the test is retried once, then becomes a ruling_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      const result = await arbitrate(repo, [{ write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("rejected", "The test matches the AC.") } }]);
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[0]).not.toContain("RULING_TOUCHED_TESTS");
      expect(result.prompts[1]).toContain("RULING_TOUCHED_TESTS");
      const [kept = ""] = (await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1-step/"], repo.root)).split("\n");
      expect(await git(["show", `${kept}:${RED_TEST_FILE}`], repo.root)).toBe(EDITED_TEST.trim());
      expect(ofStep(result.steps, "ruling")).toEqual([]);
      expect(result.steps.at(-1)).toMatchObject({ step: "defect", kind: "ruling_failed", target: TARGET });
      expect(await git(["rev-parse", STORY_BRANCH], repo.root)).toBe(result.before);
    });
  });
});

describe("REQ-056/S-2 the accepted ruling record", () => {
  it("REQ-056/S-2/AC-3 holds one new fingerprint of the test files without the host test, and the dispute's commit", async () => {
    await withStoryRepo(async (repo) => {
      await commitHostTest(await redDone(repo));
      await appendLine(repo.root, STEPS, DISPUTE);
      const fake = await fakeClaude(join(repo.root, "..", "fake-arbitrate"), [
        { write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted", "The AC asks for a double.") } },
      ]);
      const result = await fx(["story", "arbitrate", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const commit = await commitWithSubject(repo.root, STORY_BRANCH, `test(${TARGET}): dispute 1`);
      await expectHostTestAt(repo.root, commit);
      const steps = await jsonLines(repo.root, STEPS);
      const rulings = ofStep(steps, "ruling");
      expect(rulings).toHaveLength(1);
      expect(rulings[0]?.["verdict"]).toBe("accepted");
      await expectTestsRecord(repo.root, rulings[0], commit);
      const red = fingerprintOf(ofStep(steps, "red").at(-1));
      expect(typeof red).toBe("string");
      expect(fingerprintOf(rulings[0])).not.toBe(red);
    });
  });

  it.each([
    { name: "of a run that did not end", old: false, run: { write: { [RULING_FILE]: ruling("rejected", "The test matches the AC.") }, ...CUT } },
    { name: "left by an earlier dispute", old: true, run: {} },
  ])("REQ-009/S-5/AC-4 a ruling $name decides nothing", async ({ old, run }) => {
    await withStoryRepo(async (repo) => {
      const result = await arbitrate(repo, [run], [DISPUTE], old ? { [RULING_FILE]: ruling("rejected", "An older dispute.") } : {});
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(2);
      expect(ofStep(result.steps, "ruling")).toEqual([]);
      expect(result.steps.at(-1)).toMatchObject({ step: "defect", kind: "ruling_failed", target: TARGET });
    });
  });
});
