import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adopted, dropSteps, expectLeftToAPerson, ofStep } from "../../support/adopt-state.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  MATH_FILE,
  MATH_GOOD,
  redDone,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
} from "../../support/story-repo.ts";
import { commitWithSubject, expectTestsRecord } from "../../support/tests-record.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const DISPUTE_FILE = ".fx/dispute.yaml";
const RULING_FILE = ".fx/ruling.yaml";
const AT = "2026-12-07T10:00:00.000Z";
const DEVELOPER = "Make the failing tests of story";

const FIELDS = {
  test: RED_TEST_FILE,
  title: "REQ-010/S-1/AC-1 doubles",
  criterion: "REQ-010/S-1/AC-1",
  claim: "The AC asks for a double of three; the test doubles two.",
  evidence: "expected double(2) to be 4",
};

const DISPUTE_TEXT = ["format: 1", ...Object.entries(FIELDS).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), ""].join("\n");

/** The disputed test, fixed by the test author; `MATH_GOOD` makes it pass. */
const EDITED_TEST = RED_TEST.replace("expect(double(2)).toBe(4)", "expect(double(3)).toBe(6)");

function ruling(verdict: "accepted" | "rejected", reason: string): string {
  return ["format: 1", `verdict: ${verdict}`, `reason: ${JSON.stringify(reason)}`, ""].join("\n");
}

async function branchSubjects(root: string): Promise<string[]> {
  return (await git(["log", "--reverse", "--format=%s", `main..${STORY_BRANCH}`], root)).split("\n");
}

describe("REQ-009/S-6 fx story run goes through disputes", () => {
  it("REQ-009/S-6/AC-2 an accepted dispute lands with the red, dispute and green commits in order", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [DISPUTE_FILE]: DISPUTE_TEXT } },
        { write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted", "The AC asks for a double of three.") } },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(4);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("landed");
      expect(await branchSubjects(repo.root)).toEqual([`test(${TARGET}): red`, `test(${TARGET}): dispute 1`, `feat(${TARGET}): green`]);
    });
  });

  it("REQ-009/S-6/AC-2 a rejected dispute adds no dispute commit and the developer gets the ruling", async () => {
    await withStoryRepo(async (repo) => {
      const reason = "The test matches the AC.";
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [DISPUTE_FILE]: DISPUTE_TEXT } },
        { write: { [RULING_FILE]: ruling("rejected", reason) } },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(4);
      expect(prompts[3]).toContain("Ruling on your dispute");
      expect(prompts[3]).toContain(reason);
      expect(await branchSubjects(repo.root)).toEqual([`test(${TARGET}): red`, `feat(${TARGET}): green`]);
    });
  });

  it("REQ-009/S-6/AC-3 a run after an unruled dispute starts with the arbitration", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: AT, level: "L0", target: TARGET, step: "dispute", n: 1, ...FIELDS });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RULING_FILE]: ruling("rejected", "The test matches the AC.") } },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const prompts = await fake.prompts();
      expect(prompts.length, result.stdout + result.stderr).toBeGreaterThan(0);
      expect(prompts[0]).toContain(FIELDS.claim);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(false);
    });
  });

  it("REQ-009/S-6/AC-3 a run after a ruled dispute starts with the developer, who gets the ruling", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const reason = "The test matches the AC.";
      await appendLine(repo.root, STEPS, { at: AT, level: "L0", target: TARGET, step: "dispute", n: 1, ...FIELDS });
      await appendLine(repo.root, STEPS, { at: AT, level: "L0", target: TARGET, step: "ruling", n: 1, verdict: "rejected", reason });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(true);
      expect(prompts[0]).toContain("Ruling on your dispute");
      expect(prompts[0]).toContain(reason);
    });
  });
});

describe("REQ-074/S-1 fx story run adopts an accepted dispute", () => {
  it("REQ-074/S-1/AC-5 writes the ruling of a dispute commit without its record, with no arbitration", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: AT, level: "L0", target: TARGET, step: "dispute", n: 1, ...FIELDS });
      const author = await fakeClaude(join(repo.root, "..", "fake-arbitrate"), [
        { write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted", "The AC asks for a double of three.") } },
      ]);
      const arbitrated = await fx(["story", "arbitrate", TARGET], repo.root, author.env);
      expect(arbitrated.code, arbitrated.stdout + arbitrated.stderr).toBe(0);
      const commit = await commitWithSubject(repo.root, STORY_BRANCH, `test(${TARGET}): dispute 1`);
      await dropSteps(repo.root, ["ruling"]);

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(adopted("ruling", commit));
      const rulings = await ofStep(repo.root, "ruling");
      expect(rulings).toHaveLength(1);
      expect(rulings[0]).toMatchObject({ n: 1, verdict: "accepted" });
      expect(rulings[0]?.["reason"]).toContain(commit.slice(0, 7));
      await expectTestsRecord(repo.root, rulings[0], commit);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(true);
    });
  });

  it("REQ-074/S-1/AC-8 adopts no dispute commit followed by one outside the test folder", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await appendLine(repo.root, STEPS, { at: AT, level: "L0", target: TARGET, step: "dispute", n: 1, ...FIELDS });
      const author = await fakeClaude(join(repo.root, "..", "fake-arbitrate"), [
        { write: { [RED_TEST_FILE]: EDITED_TEST, [RULING_FILE]: ruling("accepted", "The AC asks for a double of three.") } },
      ]);
      await fx(["story", "arbitrate", TARGET], repo.root, author.env);
      await dropSteps(repo.root, ["ruling"]);
      await writeFile(join(worktree, "own-rules.md"), "Written by an agent.\n");
      await git(["add", "--", "own-rules.md"], worktree);
      await git(["commit", "-q", "-m", "docs: own rules"], worktree);
      await expectLeftToAPerson(repo, "ruling", "own-rules.md");
    });
  });
});
