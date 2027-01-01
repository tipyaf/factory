import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { commitRecorded } from "../../../src/loop/committing.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { adopted, dropSteps, expectLeftToAPerson, ofStep, STORY_BRANCH } from "../../support/adopt-state.ts";
import { CI, CI_FILE, commitByHand, HOST_FOLDER, NAME_OR_TAKE_OFF, named, TAKE_OFF, tipOf } from "../../support/hand-commits.ts";
import { INTEGRATION } from "../../support/integration-commit.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  redDone,
  STEPS,
  STORY,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { commitWithSubject, expectTestsRecord } from "../../support/tests-record.ts";

/** A path that neither agent of REQ-010/S-1 may write. */
const OUTSIDE_FILE = "docs/own-rules.md";
const OUTSIDE = { [OUTSIDE_FILE]: "Our own rules.\n" };
const GREEN = `feat(${TARGET}): green`;
/** The subject of a green commit with the line that the kernel writes, which an agent can write too. */
const GREEN_WITH_LINE = `${GREEN}\n\nFx-Record: {}`;
const REASON = "a commit with changes outside the writable paths taken back";

async function put(worktree: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(worktree, path)), { recursive: true });
    await writeFile(join(worktree, path), text);
    await git(["add", "--", path], worktree);
  }
}

/** Commits the files on the story branch, as an agent that has git would. */
async function commitFiles(worktree: string, message: string, files: Readonly<Record<string, string>>): Promise<void> {
  await put(worktree, files);
  await git(["commit", "-q", "-m", message], worktree);
}

/** Merges an empty side commit; the merge itself brings the file outside, which no other commit shows. */
async function mergeOutside(worktree: string): Promise<void> {
  const side = await git(["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "side"], worktree);
  await git(["merge", "-q", "--no-ff", "--no-commit", side], worktree);
  await commitFiles(worktree, "merge side", OUTSIDE);
}

/** The green alone goes: the developer works again from the red commit, and what the refused commit held does not land. */
async function takenBack(repo: StoryRepo, red: string): Promise<void> {
  const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
  const result = await fx(["story", "run", TARGET], repo.root, fake.env);
  const said = result.stdout + result.stderr;
  expect(result.stdout).not.toContain("adopted green");
  const discards = await ofStep(repo.root, "discard");
  expect(discards, said).toMatchObject([{ paths: [OUTSIDE_FILE, MATH_FILE] }]);
  expect(discards[0]?.["reason"]).toBe(`${REASON}: ${OUTSIDE_FILE}`);
  expect(await fake.prompts(), said).toHaveLength(1);
  expect(result.code, said).toBe(0);
  expect(await git(["log", "--format=%s", `${red}..${STORY_BRANCH}`], repo.root)).toBe(GREEN);
  expect(await git(["diff", "--name-only", red, STORY_BRANCH], repo.root)).toBe(MATH_FILE);
}

/** A person's commit, then the kernel's green: the person accepts the path in the story, and the green is adopted as it is. */
async function keptByAPerson(repo: StoryRepo): Promise<void> {
  await expectLeftToAPerson(repo, "green", OUTSIDE_FILE);
  const green = await commitWithSubject(repo.root, STORY_BRANCH, GREEN);
  const story = await readFile(join(repo.root, STORY), "utf8");
  await writeFile(join(repo.root, STORY), story.replace("predicted_files:\n", `predicted_files:\n  - ${OUTSIDE_FILE}\n`));
  for (const args of [["spec", "amend", TARGET, "--reason", "the story may change the rules"], ["story", "retry", TARGET, "--reason", "the commit is mine, keep it", "--cause", "spec"]]) {
    const done = await fx(args, repo.root);
    expect(done.code, done.stdout + done.stderr).toBe(0);
  }
  const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
  const result = await fx(["story", "run", TARGET], repo.root, fake.env);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain(adopted("green", green));
  expect(await fake.prompts()).toEqual([]);
  expect(await ofStep(repo.root, "defect")).toHaveLength(1);
  expect(await git(["show", `fx/REQ-010/integration:${OUTSIDE_FILE}`], repo.root)).toBe("Our own rules.");
}

const leftToAPerson = (repo: StoryRepo): Promise<void> => expectLeftToAPerson(repo, "green", OUTSIDE_FILE);

interface GreenCase {
  readonly name: string;
  readonly commits: (worktree: string, repo: StoryRepo) => Promise<void>;
  readonly expected: (repo: StoryRepo, red: string) => Promise<void>;
}

const GREEN_CASES: readonly GreenCase[] = [
  { name: "the green commit itself", commits: (worktree) => commitFiles(worktree, GREEN, { [MATH_FILE]: MATH_GOOD, ...OUTSIDE }), expected: takenBack },
  { name: "the green commit, whose tests fail too", commits: (worktree) => commitFiles(worktree, GREEN, { [MATH_FILE]: "export const double = 1;\n", ...OUTSIDE }), expected: takenBack },
  { name: "a green commit with an Fx-Record line", commits: (worktree) => commitFiles(worktree, GREEN_WITH_LINE, { [MATH_FILE]: MATH_GOOD, ...OUTSIDE }), expected: takenBack },
  {
    name: "a commit before a clean green",
    commits: async (worktree) => {
      await commitFiles(worktree, "docs: own rules", OUTSIDE);
      await commitFiles(worktree, GREEN, { [MATH_FILE]: MATH_GOOD });
    },
    expected: leftToAPerson,
  },
  {
    name: "a commit after a green with an Fx-Record line",
    commits: async (worktree) => {
      await commitFiles(worktree, GREEN_WITH_LINE, { [MATH_FILE]: MATH_GOOD });
      await commitFiles(worktree, "docs: own rules", OUTSIDE);
    },
    expected: leftToAPerson,
  },
  {
    name: "a merge before a green with an Fx-Record line",
    commits: async (worktree) => {
      await mergeOutside(worktree);
      await commitFiles(worktree, GREEN_WITH_LINE, { [MATH_FILE]: MATH_GOOD });
    },
    expected: leftToAPerson,
  },
  {
    name: "a person's commit before the kernel's own green",
    commits: async (worktree, repo) => {
      await commitFiles(worktree, "docs: own rules", OUTSIDE);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      await fx(["story", "green", TARGET], repo.root, fake.env);
      await dropSteps(repo.root, ["green"]);
    },
    expected: keptByAPerson,
  },
];

describe("REQ-074/S-1 commits outside the writable paths are never adopted", () => {
  it.each(GREEN_CASES)("REQ-074/S-1/AC-7 adopts no green, before any check, when a file outside the writable paths is changed by $name", async ({ commits, expected }) => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const red = await git(["rev-parse", STORY_BRANCH], repo.root);
      await commits(worktree, repo);
      await expected(repo, red);
    });
  });

  it("REQ-074/S-1/AC-8 adopts no red followed by a commit outside the test folder", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await dropSteps(repo.root, ["red"]);
      await commitFiles(worktree, "docs: own rules", OUTSIDE);
      await expectLeftToAPerson(repo, "red", OUTSIDE_FILE);
    });
  });
});

describe("REQ-078/S-2 fx story run judges the commits of the story branch", () => {
  it("REQ-078/S-2/AC-2 stops before any agent on a stray commit, reverted or not, and lands a story whose stray commit the kernel took back", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const stray = await commitByHand(worktree, "chore: stray", CI);
      await git(["rm", "-q", "--", CI_FILE], worktree);
      await git(["commit", "-q", "-m", "chore: undo"], worktree);
      const undo = await git(["rev-parse", "HEAD"], worktree);
      const integration = await tipOf(repo.root, INTEGRATION);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const said = result.stdout + result.stderr;
      expect(result.code, said).toBe(1);
      for (const [commit, subject] of [[stray, "chore: stray"], [undo, "chore: undo"]] as const) {
        expect(said).toContain(`${named(commit, subject)}changes ${CI_FILE}, outside what its author may write${NAME_OR_TAKE_OFF}`);
      }
      expect(await fake.prompts()).toEqual([]);
      expect(await ofStep(repo.root, "defect")).toMatchObject([{ kind: "branch_moved" }]);
      expect(await tipOf(repo.root, STORY_BRANCH)).toBe(undo);
      expect(await tipOf(repo.root, INTEGRATION)).toBe(integration);
    });

    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: CI, commit: "chore: stray" }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(2);
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
      expect(await git(["log", "--full-history", "--format=%H", `refs/heads/${INTEGRATION}`, "--", CI_FILE], repo.root)).toBe("");
    });
  });
});

const HOST_TEST = ['import { expect, it } from "vitest";', 'it("REQ-010/S-1/AC-1 host", () => { expect(1 + 1).toBe(2); });', ""].join("\n");

/** Red done, then `before`, the kernel's green without its record, and the run, whose developer fails when it is asked. */
async function greenAdoptedAfter(repo: StoryRepo, before: (worktree: string) => Promise<unknown>): Promise<{ readonly code: number; readonly said: string; readonly green: string }> {
  const worktree = await redDone(repo);
  await before(worktree);
  const developer = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
  await fx(["story", "green", TARGET], repo.root, developer.env);
  await dropSteps(repo.root, ["green"]);
  const green = await commitWithSubject(repo.root, `refs/heads/${STORY_BRANCH}`, GREEN);
  const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
  const result = await fx(["story", "run", TARGET], repo.root, fake.env);
  expect(await fake.prompts()).toEqual([]);
  return { code: result.code, said: result.stdout + result.stderr, green };
}

describe("REQ-078/S-2 the adoption of a green allows what the landing allows", () => {
  it("REQ-078/S-2/AC-5 adopts and lands a green made after a person's host test", async () => {
    await withStoryRepo(async (repo) => {
      const { code, said, green } = await greenAdoptedAfter(repo, (worktree) => commitByHand(worktree, "test: host", { [`${HOST_FOLDER}/a.test.ts`]: HOST_TEST }));
      expect(code, said).toBe(0);
      expect(said).toContain(adopted("green", green));
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
    });
  });

  it("REQ-078/S-2/AC-5 adopts and lands a green made after a merge of main, and refuses one made after a person's host declaration file", async () => {
    await withStoryRepo(async (repo) => {
      const { code, said, green } = await greenAdoptedAfter(repo, async (worktree) => {
        await commitByHand(repo.root, "docs: main", { "docs/m.md": "Main.\n" });
        await git(["merge", "-q", "--no-ff", "-m", "merge main", "refs/heads/main"], worktree);
      });
      expect(code, said).toBe(0);
      expect(said).toContain(adopted("green", green));
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
    });

    await withStoryRepo(async (repo) => {
      const { code, said } = await greenAdoptedAfter(repo, (worktree) => commitByHand(worktree, "test: host types", { [`${HOST_FOLDER}/a.d.ts`]: "export declare const a: number;\n" }));
      expect(code, said).toBe(1);
      expect(said.split("\n").find((line) => line.includes("STORY_BRANCH_MOVED"))).toContain(`${HOST_FOLDER}/a.d.ts`);
      expect(await ofStep(repo.root, "landed")).toEqual([]);
    });
  });
});

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const RED = `test(${TARGET}): red`;
const REVIEW = `test(${TARGET}): review`;
const DISPUTE = `test(${TARGET}): dispute 1`;
const DEVELOPER = "Make the failing tests of story";
const DATA_FILE = "packages/kernel/test/support/data.ts";
/** A file that `*.log` in .gitignore ignores. */
const SAMPLE_LOG = "packages/kernel/test/support/sample.log";
const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";
const GAP_TEST = ['import { expect, it } from "vitest";', 'import { double } from "../../src/math.ts";', 'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });', ""].join("\n");
/** Tests with the titles of the criteria, that prove nothing. */
const EMPTY_TEST = ['import { expect, it } from "vitest";', ...["AC-1 doubles", "AC-2 halves"].map((title) => `it("${TARGET}/${title}", () => { expect(1).toBe(1); });`), ""].join("\n");

const DISPUTED = { test: RED_TEST_FILE, title: `${TARGET}/AC-1 doubles`, criterion: `${TARGET}/AC-1`, claim: "The AC asks for a double of three.", evidence: "expected double(2) to be 4" };
const DISPUTED_AGAIN = { ...DISPUTED, title: `${TARGET}/AC-2 halves`, criterion: `${TARGET}/AC-2`, claim: "The AC asks for a half of six." };

function yaml(fields: Readonly<Record<string, string>>): string {
  return ["format: 1", ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), ""].join("\n");
}

const disputes = (fields: Readonly<Record<string, string>>): FakeRun => ({ write: { ".fx/dispute.yaml": yaml(fields) } });

type Row = Record<string, unknown>;

/** The only commit with this subject was recorded before it was made, and before its step record; returns both records. */
async function expectRecordedFirst(root: string, subject: string, of: string): Promise<{ readonly committing: Row; readonly record: Row }> {
  const commit = await commitWithSubject(root, STORY_BRANCH, subject);
  const tree = await git(["rev-parse", `${commit}^{tree}`], root);
  const steps = (await jsonLines(root, STEPS)).filter((row) => row["target"] === TARGET);
  const found = steps.filter((row) => row["step"] === "committing" && row["tree"] === tree);
  expect(found, subject).toHaveLength(1);
  const committing = found[0] ?? {};
  expect(committing, subject).toMatchObject({ of, parent: await git(["rev-parse", `${commit}^`], root), level: "L0" });
  const at = steps.findIndex((row) => row["step"] === of);
  expect(at, subject).toBeGreaterThan(steps.indexOf(committing));
  return { committing, record: steps[at] ?? {} };
}

/** Runs the agents until the story lands; returns the `of` of each `committing` record, in order. */
async function landedCommittings(repo: StoryRepo, runs: readonly FakeRun[]): Promise<unknown[]> {
  const fake = await fakeClaude(join(repo.root, "..", "fake"), runs);
  const result = await fx(["story", "run", TARGET], repo.root, fake.env);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  expect(await fake.prompts()).toHaveLength(runs.length);
  return (await ofStep(repo.root, "committing")).map((row) => row["of"]);
}

describe("REQ-078/S-4 the kernel records a commit before it makes it", () => {
  it("REQ-078/S-4/AC-1 records the red, the green and the review tests, and not the review fix", async () => {
    await withStoryRepo(async (repo) => {
      const proof = `grep -q Math.floor ${MATH_FILE}`;
      const review = ["format: 1", "findings:", "  - title: Half is not a whole number", "    severity: medium", `    criterion: ${TARGET}/AC-2`, "    proof:", `      command: ${proof}`, "      output: expected 2, got 2.5", ""].join("\n");
      const more = RED_TEST.replace("expect(half(4)).toBe(2);", "expect(half(4)).toBe(2); expect(half(5)).toBe(2);");
      const committings = await landedCommittings(repo, [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": review } },
        { write: { [RED_TEST_FILE]: more, [DATA_FILE]: "export const DATA = [1, 2];\n" } },
        { write: { [MATH_FILE]: MATH_GOOD.replace("n / 2", "Math.floor(n / 2)") } },
      ]);
      expect(committings).toEqual(["red", "green", "review_red"]);
      await commitWithSubject(repo.root, STORY_BRANCH, `feat(${TARGET}): review fix`);

      const red = await expectRecordedFirst(repo.root, RED, "red");
      expect(red.committing["story"]).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(red.committing["story"]).toBe(red.record["story"]);
      await expectRecordedFirst(repo.root, GREEN, "green");
      const round = await expectRecordedFirst(repo.root, REVIEW, "review_red");
      expect(round.committing["changedTests"]).toEqual([{ file: RED_TEST_FILE, title: `${TARGET}/AC-2 halves` }]);
      expect(round.committing["changedTests"]).toEqual(round.record["changedTests"]);
      expect(round.committing["supportChanged"]).toEqual([DATA_FILE]);
      expect(round.committing["supportChanged"]).toEqual(round.record["supportChanged"]);
    }, REVIEW_ON);
  });

  it("REQ-078/S-4/AC-1 records the accepted dispute, and not the rejected one", async () => {
    await withStoryRepo(async (repo) => {
      const edited = RED_TEST.replace("expect(double(2)).toBe(4)", "expect(double(3)).toBe(6)");
      const committings = await landedCommittings(repo, [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        disputes(DISPUTED),
        { write: { [RED_TEST_FILE]: edited, ".fx/ruling.yaml": yaml({ verdict: "accepted", reason: "The AC asks for a double of three." }) } },
        disputes(DISPUTED_AGAIN),
        { write: { ".fx/ruling.yaml": yaml({ verdict: "rejected", reason: "The test matches the AC." }) } },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      expect((await ofStep(repo.root, "ruling")).map((row) => row["verdict"])).toEqual(["accepted", "rejected"]);
      expect(committings).toEqual(["red", "ruling", "green"]);
      await expectRecordedFirst(repo.root, RED, "red");
      const { committing, record } = await expectRecordedFirst(repo.root, DISPUTE, "ruling");
      expect(committing["n"]).toBe(1);
      expect(record["n"]).toBe(1);
    });
  });
});

/** The tip, a red or a dispute, is refused without any agent, and again after a retry; the branch stays. */
async function expectNotTheKernels(repo: StoryRepo, step: "red" | "ruling" | "green", subject: string): Promise<void> {
  const tip = await tipOf(repo.root, STORY_BRANCH);
  const refused = step === "green" ? await commitWithSubject(repo.root, STORY_BRANCH, subject) : tip;
  const advice = step === "green" ? "; take the commits on top of it off the story branch, so that its checks run again, then run fx story retry" : TAKE_OFF;
  const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
  const message = `${named(refused, subject)}has no record that the kernel made it, so ${step} is not adopted${advice}`;
  for (const count of [1, 2]) {
    const result = await fx(["story", "run", TARGET], repo.root, fake.env);
    const said = result.stdout + result.stderr;
    expect(result.code, said).toBe(1);
    expect(said).toContain(message);
    expect(said).not.toContain(`adopted ${step} from`);
    expect((await ofStep(repo.root, "defect")).map((row) => row["kind"]), said).toEqual(Array.from({ length: count }, () => "branch_moved"));
    expect(await ofStep(repo.root, step)).toEqual([]);
    expect(await fake.prompts()).toEqual([]);
    expect(await tipOf(repo.root, STORY_BRANCH)).toBe(tip);
    const retry = await fx(["story", "retry", TARGET, "--reason", "try the same run again", "--cause", "code"], repo.root);
    expect(retry.code, retry.stdout + retry.stderr).toBe(0);
  }
}

async function started(repo: StoryRepo): Promise<string> {
  const start = await fx(["story", "start", TARGET], repo.root);
  expect(start.code, start.stdout + start.stderr).toBe(0);
  return join(repo.worktrees, "REQ-010-S-1");
}

interface ByHand {
  readonly name: string;
  readonly step: "red" | "ruling" | "green";
  readonly subject: string;
  readonly commit: (repo: StoryRepo) => Promise<unknown>;
}

const BY_HAND: readonly ByHand[] = [
  {
    name: "a red with an Fx-Record line",
    step: "red",
    subject: RED,
    commit: async (repo) => {
      const line = JSON.stringify({ story: fingerprintText(await readFile(join(repo.root, STORY), "utf8")) });
      await commitByHand(await started(repo), `${RED}\n\nFx-Record: ${line}`, { [RED_TEST_FILE]: EMPTY_TEST });
    },
  },
  {
    name: "a dispute with an Fx-Record line",
    step: "ruling",
    subject: DISPUTE,
    commit: async (repo) => {
      const worktree = await redDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "dispute", n: 1, ...DISPUTED });
      await commitByHand(worktree, `${DISPUTE}\n\nFx-Record: {"n":1}`, { [RED_TEST_FILE]: EMPTY_TEST });
    },
  },
  {
    name: "a red with no Fx-Record line",
    step: "red",
    subject: RED,
    commit: async (repo) => commitByHand(await started(repo), RED, { [RED_TEST_FILE]: EMPTY_TEST }),
  },
  {
    name: "a green under another commit",
    step: "green",
    subject: GREEN,
    commit: async (repo) => {
      const worktree = await redDone(repo);
      await commitByHand(worktree, GREEN, { [MATH_FILE]: MATH_GOOD });
      await commitByHand(worktree, "chore: tidy", { [MATH_FILE]: `${MATH_GOOD}// tidy\n` });
    },
  },
];

describe("REQ-078/S-4 a commit that the kernel did not record", () => {
  it.each(BY_HAND)("REQ-078/S-4/AC-3 stops the run before any agent, for $name", async ({ step, subject, commit }) => {
    await withStoryRepo(async (repo) => {
      await commit(repo);
      await expectNotTheKernels(repo, step, subject);
    });
  });

  it("REQ-078/S-4/AC-3 stops the run for a merge with the tree and the first parent of the kernel's red", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await dropSteps(repo.root, ["red"]);
      const message = await git(["log", "-1", "--format=%B"], worktree);
      const side = await git(["commit-tree", "HEAD~1^{tree}", "-p", "HEAD~1", "-m", "side"], worktree);
      const merge = await git(["commit-tree", "HEAD^{tree}", "-p", "HEAD~1", "-p", side, "-m", message], worktree);
      await git(["reset", "-q", "--hard", merge], worktree);
      await expectNotTheKernels(repo, "red", RED);
    });
  });

  it("REQ-078/S-4/AC-4 takes back a green whose source fails the tests, then the developer works and the story lands", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const forged = await commitByHand(worktree, GREEN_WITH_LINE, { [MATH_FILE]: MATH_GOOD.replace("n / 2", "n") });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const said = result.stdout + result.stderr;
      expect(result.code, said).toBe(0);
      expect(said).not.toContain("adopted green");
      expect(await ofStep(repo.root, "discard"), said).toMatchObject([{ paths: [MATH_FILE], reason: "a green commit that fails the checks of the green step taken back" }]);
      const kept = String((await ofStep(repo.root, "discard"))[0]?.["kept"]);
      expect(await git(["show", `${kept}:${MATH_FILE}`], repo.root)).toBe(MATH_GOOD.replace("n / 2", "n").trim());
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(true);
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
      expect(await git(["for-each-ref", "--contains", forged, "refs/heads"], repo.root)).toBe("");
    });
  });

  it("REQ-078/S-4/AC-4 takes back a review round that weakens a red test although its proof holds, and the test author runs", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: `git cat-file -e HEAD:${GAP_TEST_FILE}`, output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      const weak = RED_TEST.replace("expect(half(4)).toBe(2)", 'expect(typeof half(4)).toBe("number")');
      expect(weak).not.toBe(RED_TEST);
      const forged = await commitByHand(worktree, `${REVIEW}\n\nFx-Record: {}`, { [RED_TEST_FILE]: weak, [GAP_TEST_FILE]: GAP_TEST });

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const said = result.stdout + result.stderr;
      expect(said).not.toContain("adopted review_red");
      expect(await ofStep(repo.root, "discard"), said).toMatchObject([{ paths: [GAP_TEST_FILE, RED_TEST_FILE] }]);
      const prompts = await fake.prompts();
      expect(prompts, said).toHaveLength(1);
      expect(prompts[0]).toContain("Write failing tests that prove the review findings");
      expect(await git(["for-each-ref", "--contains", forged, "refs/heads"], repo.root)).toBe("");
      const again = await commitWithSubject(repo.root, STORY_BRANCH, REVIEW);
      expect((await ofStep(repo.root, "review_red")).map((row) => row["tests"])).toMatchObject([{ commit: again }]);
      expect(await git(["show", `${STORY_BRANCH}:${RED_TEST_FILE}`], repo.root)).toBe(RED_TEST.trim());
      expect(result.code, said).toBe(0);
    }, REVIEW_ON);
  });

  it("REQ-078/S-4/AC-5 adopts the kernel's red with the facts of its record, not those of a rewritten line", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const [removed] = await dropSteps(repo.root, ["red"]);
      const forged = `sha256:${"0".repeat(64)}`;
      await git(["commit", "-q", "--amend", "--no-verify", "-m", `${RED}\n\nFx-Record: ${JSON.stringify({ story: forged })}`], worktree);
      const commit = await tipOf(repo.root, STORY_BRANCH);

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(adopted("red", commit));
      const reds = await ofStep(repo.root, "red");
      expect(reds).toHaveLength(1);
      expect(reds[0]?.["story"]).toBe(removed?.["story"]);
      expect(reds[0]?.["story"]).toBe((await ofStep(repo.root, "committing")).find((row) => row["of"] === "red")?.["story"]);
      await expectTestsRecord(repo.root, reds[0], commit);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(true);
      expect(await ofStep(repo.root, "landed")).toHaveLength(1);
    });
  });
});

describe("REQ-078/S-4 the commit of one folder", () => {
  it("REQ-078/S-4/AC-6 leaves a change staged outside the folder out of the commit and of the recorded tree", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await started(repo);
      const parent = await tipOf(repo.root, STORY_BRANCH);
      await put(worktree, { [MATH_FILE]: MATH_GOOD });
      await mkdir(dirname(join(worktree, GAP_TEST_FILE)), { recursive: true });
      await writeFile(join(worktree, GAP_TEST_FILE), GAP_TEST);
      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error(JSON.stringify(context));
      // `--no-verify` leaves this hook: git refuses the commit unless the record that proves it is already written.
      const hooks = join(repo.root, "..", "hooks");
      await mkdir(hooks);
      await writeFile(join(hooks, "prepare-commit-msg"), `#!/bin/sh\ngrep -q '"committing"' '${join(repo.root, STEPS)}'\n`, { mode: 0o755 });
      await git(["config", "core.hooksPath", hooks], repo.root);

      const { commitRecorded } = await import("../../../src/loop/committing.ts");
      await commitRecorded(context, () => "2026-12-30T00:00:00.000Z", REVIEW, { of: "review_red", changedTests: [], supportChanged: [] }, "packages/kernel/test");

      const commit = await tipOf(repo.root, STORY_BRANCH);
      expect(await git(["diff", "--name-only", parent, commit], repo.root)).toBe(GAP_TEST_FILE);
      const tree = await git(["rev-parse", `${commit}^{tree}`], repo.root);
      expect(await ofStep(repo.root, "committing")).toMatchObject([{ of: "review_red", parent, tree }]);
      expect(await git(["rev-parse", `${commit}^`], repo.root)).toBe(parent);
      expect(await readFile(join(worktree, MATH_FILE), "utf8")).toBe(MATH_GOOD);
    });
  });
});

describe("REQ-078/S-4 a red by hand whose message git trims", () => {
  it("REQ-078/S-4/AC-3 stops the run for a red by hand whose subject line ends with a space", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await started(repo);
      await git(["config", "commit.cleanup", "verbatim"], repo.root);
      await commitByHand(worktree, `${RED} `, { [RED_TEST_FILE]: EMPTY_TEST });
      expect(await git(["log", "-1", "--format=[%s]"], worktree)).toBe(`[${RED}]`);
      await expectNotTheKernels(repo, "red", RED);
    });
  });
});

describe("REQ-078/S-4 a file that git ignores, staged under the folder", () => {
  it("REQ-078/S-4/AC-6 commits and records an ignored file staged under the folder, and not a change staged outside it", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await started(repo);
      const parent = await tipOf(repo.root, STORY_BRANCH);
      await put(worktree, { [MATH_FILE]: MATH_GOOD, [GAP_TEST_FILE]: GAP_TEST });
      await mkdir(dirname(join(worktree, SAMPLE_LOG)), { recursive: true });
      await writeFile(join(worktree, SAMPLE_LOG), "-3\n");
      await git(["add", "-f", "--", SAMPLE_LOG], worktree);
      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error(JSON.stringify(context));

      await commitRecorded(context, () => "2026-12-30T00:00:00.000Z", REVIEW, { of: "review_red", changedTests: [], supportChanged: [SAMPLE_LOG] }, "packages/kernel/test");

      const commit = await tipOf(repo.root, STORY_BRANCH);
      expect((await git(["diff", "--name-only", parent, commit], repo.root)).split("\n")).toEqual([SAMPLE_LOG, GAP_TEST_FILE]);
      const tree = await git(["rev-parse", `${commit}^{tree}`], repo.root);
      expect(await ofStep(repo.root, "committing")).toMatchObject([{ of: "review_red", parent, tree }]);
      expect(await readFile(join(worktree, MATH_FILE), "utf8")).toBe(MATH_GOOD);
    }, { ".gitignore": "node_modules/\n*.log\n" });
  });
});
