import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { adopted, dropSteps, expectLeftToAPerson, ofStep, STORY_BRANCH } from "../../support/adopt-state.ts";
import { CI, CI_FILE, commitByHand, HOST_FOLDER, NAME_OR_TAKE_OFF, named, tipOf } from "../../support/hand-commits.ts";
import { INTEGRATION } from "../../support/integration-commit.ts";
import { fakeClaude, fx, git, MATH_FILE, MATH_GOOD, redDone, STORY, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { commitWithSubject } from "../../support/tests-record.ts";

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
