import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adopted, dropSteps, expectLeftToAPerson, ofStep, untimed } from "../../support/adopt-state.ts";
import {
  appendLine,
  fakeClaude,
  FIXTURES,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { RESTART_WAYS } from "../../support/integration-commit.ts";
import { commitWithSubject } from "../../support/tests-record.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const BUG_PROOF = `grep -q Math.floor ${MATH_FILE}`;
const REVIEW = ["format: 1", "findings:", "  - title: Half is not a whole number", "    severity: medium", `    criterion: ${TARGET}/AC-2`, "    proof:", `      command: ${BUG_PROOF}`, "      output: expected 2, got 2.5", ""].join("\n");
/** The red test file with one more AC-2 test, failing on MATH_GOOD. */
const RED_TEST_PLUS = RED_TEST + 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';
const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.floor(n / 2); }\n";
const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";
const GAP_TEST = ['import { expect, it } from "vitest";', 'import { double } from "../../src/math.ts";', 'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });', ""].join("\n");

async function subjects(root: string, ref: string): Promise<string[]> {
  return (await git(["log", "--format=%s", ref], root)).split("\n");
}

describe("fix round resume (hotfix after REQ-012/S-7)", () => {
  it("REQ-017/S-3/AC-3 resumes after a stuck developer without the test author, and lands with one review commit", async () => {
    await withStoryRepo(async (repo) => {
      const first = await fakeClaude(join(repo.root, "..", "fake-1"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": REVIEW } },
        { write: { [RED_TEST_FILE]: RED_TEST_PLUS } },
        {},
        {},
        {},
      ]);
      const stopped = await fx(["story", "run", TARGET], repo.root, first.env);
      expect(stopped.code, stopped.stdout + stopped.stderr).toBe(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "stuck" });
      expect((await fx(["story", "retry", TARGET, "--reason", "developer killed", "--cause", "environment"], repo.root)).code).toBe(0);
      const second = await fakeClaude(join(repo.root, "..", "fake-2"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const resumed = await fx(["story", "run", TARGET], repo.root, second.env);
      expect(resumed.code, resumed.stdout + resumed.stderr).toBe(0);
      const prompts = await second.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("Half is not a whole number");
      expect(prompts[0]).not.toContain("Write failing tests that prove the review findings");
      const log = await subjects(repo.root, "fx/REQ-010/integration");
      expect(log.filter((subject) => subject === `test(${TARGET}): review`)).toHaveLength(1);
      expect(log).toContain(`land(${TARGET})`);
    }, REVIEW_ON);
  });

  it("REQ-056/S-1/AC-5 refuses a resumed round whose latest record cannot be checked, before any agent run", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: "false", output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await writeFile(join(worktree, GAP_TEST_FILE), GAP_TEST);
      await git(["add", "--", GAP_TEST_FILE], worktree);
      await git(["commit", "-q", "-m", `test(${TARGET}): review`], worktree);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_red", tests: { fingerprint: "", commit: "HEAD" } });
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("RED_RECORD_INVALID");
      expect(await fake.prompts()).toEqual([]);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "test_tampering" });
      expect(JSON.stringify(last)).toContain("RED_RECORD_INVALID");
    });
  });

  it("REQ-017/S-3/AC-4 takes back a review commit that was never recorded, then runs a fresh round", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: `git cat-file -e HEAD:${GAP_TEST_FILE}`, output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await appendLine(worktree, "packages/kernel/test/unit/stray.test.ts", { stray: true });
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", `test(${TARGET}): review`], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await git(["log", "-1", "--format=%s", "--name-only"], worktree)).toBe(`test(${TARGET}): review\n\n${GAP_TEST_FILE}`);
      expect((await subjects(worktree, "HEAD")).filter((subject) => subject === `test(${TARGET}): review`)).toHaveLength(1);
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      expect(steps.find((record) => record["step"] === "discard")).toMatchObject({ paths: ["packages/kernel/test/unit/stray.test.ts"] });
      expect(steps.slice(-2).map((record) => record["step"])).toEqual(["review_red", "review_fixed"]);
    });
  });
});

/** Fails on MATH_GOOD; when it passes, it leaves an untracked file in the worktree. */
const LITTERING_PROOF = `${BUG_PROOF} && echo proved > proof-output.txt`;

/** A fix round of one finding whose tests are committed and recorded, and whose developer run the usage limit paused; returns the worktree. */
async function pausedRound(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = { title: "Half is not a whole number", severity: "medium", criterion: `${TARGET}/AC-2`, proof: { command: LITTERING_PROOF, output: "" }, class: "fix" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  const fake = await fakeClaude(join(repo.root, "..", "fake-paused"), [
    { write: { [RED_TEST_FILE]: RED_TEST_PLUS } },
    { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 },
  ]);
  const paused = await fx(["story", "fix", TARGET], repo.root, fake.env);
  expect(paused.code, paused.stdout + paused.stderr).toBe(1);
  expect(await fake.prompts()).toHaveLength(2);
  expect((await jsonLines(repo.root, STEPS)).slice(-2).map((record) => record["step"])).toEqual(["review_red", "paused"]);
  return worktree;
}

/** Commits `text` as `file` on the story branch, even when a developer run left the file read-only; returns the new tip. */
async function commitOnBranch(worktree: string, file: string, text: string): Promise<string> {
  await chmod(join(worktree, file), 0o644);
  await writeFile(join(worktree, file), text);
  await git(["add", "--", file], worktree);
  await git(["commit", "-q", "-m", "chore: by hand"], worktree);
  return git(["rev-parse", "HEAD"], worktree);
}

describe("REQ-058/S-2 a resumed fix round that starts no agent", () => {
  it("REQ-058/S-2/AC-3 stops a resumed round whose test changed since it was recorded", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await pausedRound(repo);
      const tip = await commitOnBranch(worktree, RED_TEST_FILE, RED_TEST_PLUS.replace("toBe(2); });\n", "toBe(2.5); });\n"));
      const fake = await fakeClaude(join(repo.root, "..", "fake-resume"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain(`TEST_CHANGED ${RED_TEST_FILE}`);
      expect(await fake.prompts()).toEqual([]);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "test_tampering", target: TARGET });
      expect(await git(["rev-parse", "fx/REQ-010/S-1"], worktree)).toBe(tip);
    });
  });

  it("REQ-058/S-2/AC-4 closes a resumed round whose proof and checks pass, and leaves the worktree clean", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await pausedRound(repo);
      const tip = await commitOnBranch(worktree, MATH_FILE, MATH_FIXED);
      const fake = await fakeClaude(join(repo.root, "..", "fake-resume"), [{}]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("review closed on resume: 1 proof pass");
      expect(await fake.prompts()).toEqual([]);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "review_fixed", target: TARGET });
      expect(await git(["rev-parse", "fx/REQ-010/S-1"], worktree)).toBe(tip);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });
});

const AUTHOR = "Write failing tests that prove the review findings";
const DATA_FILE = "packages/kernel/test/support/data.ts";
/** The red test file whose AC-2 test asks for more, failing on MATH_GOOD. */
const RED_TEST_MORE = RED_TEST.replace("expect(half(4)).toBe(2);", "expect(half(4)).toBe(2); expect(half(5)).toBe(2);");

/** A reviewed story whose round has its real `test(T): review` commit, made by a run of the kernel, and no record of the round; returns the removed `review_red` and the commit. */
async function unrecordedRound(repo: StoryRepo, finding: Readonly<Record<string, unknown>>, files: Readonly<Record<string, string>>): Promise<{ removed: Record<string, unknown> | undefined; commit: string }> {
  await greenDone(repo);
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  const fake = await fakeClaude(join(repo.root, "..", "fake-round"), [{ write: files }, { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 }]);
  await fx(["story", "fix", TARGET], repo.root, fake.env);
  const commit = await commitWithSubject(repo.root, "fx/REQ-010/S-1", `test(${TARGET}): review`);
  const dropped = await dropSteps(repo.root, ["review_red", "review_fixed", "paused"]);
  return { removed: dropped.find((row) => row["step"] === "review_red"), commit };
}

describe("REQ-074/S-1 a review commit without its record", () => {
  it("REQ-074/S-1/AC-4 keeps the tests of the round when their proofs hold, and takes them back when one fails", async () => {
    await withStoryRepo(async (repo) => {
      const finding = { title: "Half is not a whole number", severity: "medium", criterion: `${TARGET}/AC-2`, proof: { command: BUG_PROOF, output: "" }, class: "fix" };
      const { removed, commit } = await unrecordedRound(repo, finding, { [RED_TEST_FILE]: RED_TEST_MORE, [DATA_FILE]: "export const DATA = [1, 2];\n" });
      expect(removed?.["changedTests"]).toEqual([{ file: RED_TEST_FILE, title: `${TARGET}/AC-2 halves` }]);
      expect(removed?.["supportChanged"]).toEqual([DATA_FILE]);

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(adopted("review_red", commit));
      const records = await ofStep(repo.root, "review_red");
      expect(records).toHaveLength(1);
      expect(untimed(records[0])).toEqual(untimed(removed));
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).not.toContain(AUTHOR);
      expect(await commitWithSubject(repo.root, "fx/REQ-010/S-1", `test(${TARGET}): review`)).toBe(commit);
    }, REVIEW_ON);

    await withStoryRepo(async (repo) => {
      const proof = `git cat-file -e HEAD:${GAP_TEST_FILE}`;
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: proof, output: "" }, class: "fix" };
      const { commit } = await unrecordedRound(repo, finding, { [GAP_TEST_FILE]: GAP_TEST });
      // The proof that held after the commit fails from now on.
      await dropSteps(repo.root, ["review"]);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [{ ...finding, proof: { command: "exit 4", output: "" } }] });

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.stdout).not.toContain("adopted review_red");
      expect((await ofStep(repo.root, "discard"))[0]).toMatchObject({ paths: [GAP_TEST_FILE] });
      expect(await ofStep(repo.root, "review_red")).toEqual([]);
      expect((await fake.prompts())[0], result.stdout + result.stderr).toContain(AUTHOR);
      expect((await git(["rev-list", "fx/REQ-010/S-1"], repo.root)).split("\n")).not.toContain(commit);
    }, REVIEW_ON);
  });

  it.each([{ name: "in the review commit itself", before: false }, { name: "in a commit before it", before: true }])("REQ-074/S-1/AC-8 adopts no round, before any check, when a file outside the test folder is changed $name", async ({ before }) => {
    await withStoryRepo(async (repo) => {
      const finding = { title: "Half is not a whole number", severity: "medium", criterion: `${TARGET}/AC-2`, proof: { command: BUG_PROOF, output: "" }, class: "fix" };
      const { commit } = await unrecordedRound(repo, finding, { [RED_TEST_FILE]: RED_TEST_MORE });
      const worktree = join(repo.worktrees, "REQ-010-S-1");
      const message = await git(["log", "-1", "--format=%B", commit], repo.root);
      const green = await git(["rev-parse", `${commit}~1`], repo.root);
      await git(["reset", "--soft", green], worktree);
      await writeFile(join(worktree, "own-rules.md"), "Written by an agent.\n");
      await git(["add", "--", "own-rules.md"], worktree);
      if (before) await git(["commit", "-q", "-m", "docs: own rules", "--", "own-rules.md"], worktree);
      await git(["commit", "-q", "-m", message], worktree);
      if (before) {
        await expectLeftToAPerson(repo, "review_red", "own-rules.md");
        return;
      }

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST_MORE } }, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const said = result.stdout + result.stderr;
      expect(result.stdout).not.toContain("adopted review_red");
      expect(await ofStep(repo.root, "discard"), said).toMatchObject([{ paths: ["own-rules.md", RED_TEST_FILE], reason: "a commit with changes outside the writable paths taken back: own-rules.md" }]);
      const kept = String((await ofStep(repo.root, "discard"))[0]?.["kept"]);
      expect(await git(["show", `${kept}:own-rules.md`], repo.root)).toBe("Written by an agent.");
      const prompts = await fake.prompts();
      expect(prompts, said).toHaveLength(2);
      expect(prompts[0]).toContain(AUTHOR);
      expect(result.code, said).toBe(0);
      expect(await git(["diff", "--name-only", green, "fx/REQ-010/S-1"], repo.root)).toBe(`${MATH_FILE}\n${RED_TEST_FILE}`);
    }, REVIEW_ON);
  });
});

describe("REQ-078/S-4 the facts of an adopted review round", () => {
  it("REQ-078/S-4/AC-5 come from the kernel's record, not from a rewritten line that hides the changed tests", async () => {
    await withStoryRepo(async (repo) => {
      const finding = { title: "Half is not a whole number", severity: "medium", criterion: `${TARGET}/AC-2`, proof: { command: BUG_PROOF, output: "" }, class: "fix" };
      const { removed } = await unrecordedRound(repo, finding, { [RED_TEST_FILE]: RED_TEST_MORE, [DATA_FILE]: "export const DATA = [1, 2];\n" });
      await git(["commit", "-q", "--amend", "--no-verify", "-m", `test(${TARGET}): review\n\nFx-Record: {}`], join(repo.worktrees, "REQ-010-S-1"));
      const commit = await commitWithSubject(repo.root, "fx/REQ-010/S-1", `test(${TARGET}): review`);

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(adopted("review_red", commit));
      const records = await ofStep(repo.root, "review_red");
      expect(records).toHaveLength(1);
      expect(records[0]?.["changedTests"]).toEqual([{ file: RED_TEST_FILE, title: `${TARGET}/AC-2 halves` }]);
      expect(records[0]?.["changedTests"]).toEqual(removed?.["changedTests"]);
      expect(records[0]?.["supportChanged"]).toEqual([DATA_FILE]);
      expect(await fake.prompts()).toHaveLength(1);
    }, REVIEW_ON);
  });
});

describe("REQ-078/S-1 a resumed fix round that finds a changed test", () => {
  it("REQ-078/S-1/AC-5 names both ways when it stops, and when the next run meets the open defect", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await pausedRound(repo);
      await commitOnBranch(worktree, RED_TEST_FILE, RED_TEST_PLUS.replace("toBe(2); });\n", "toBe(2.5); });\n"));
      const fake = await fakeClaude(join(repo.root, "..", "fake-resume"), [{ exit: 1 }]);
      const stopped = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(stopped.code, stopped.stdout + stopped.stderr).toBe(1);
      const changed = stopped.stdout.split("\n").filter((row) => row.includes("TEST_CHANGED"));
      expect(changed).not.toHaveLength(0);
      for (const row of changed) expect(row).toContain(`; ${RESTART_WAYS}`);

      const again = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(again.code, again.stdout + again.stderr).toBe(1);
      expect(again.stdout.split("\n").find((row) => row.includes("DEFECT_OPEN"))).toContain(`; ${RESTART_WAYS}`);
      const defects = await ofStep(repo.root, "defect");
      expect(defects).toMatchObject([{ kind: "test_tampering" }]);
      expect(JSON.stringify(defects)).not.toContain("fx story restart");
    });
  });
});
