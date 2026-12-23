import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { commitStateRecords } from "../../../src/loop/state-commit.ts";
import { exists } from "../../../src/loop/util.ts";
import { ALLOW_FILE, MALFORMED_ALLOW, NPM_SECRET, PLAIN_VALUE } from "../../support/fake-secrets.ts";
import { failingGit } from "../../support/failing-git.ts";
import { commitOnBranch } from "../../support/integration-commit.ts";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, redDone, RED_TEST, RED_TEST_FILE, REQ, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const STORY_BRANCH = "fx/REQ-010/S-1";

describe("REQ-004/S-6 commit order check and landing", () => {
  it("REQ-004/S-6/AC-1 a clean story lands on the integration branch", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
      expect(await git(["log", "-1", "--format=%P", `${INTEGRATION}^`], repo.root)).toBe(`${before} ${await git(["rev-parse", STORY_BRANCH], repo.root)}`);
      expect(await git(["show", `${INTEGRATION}:${MATH_FILE}`], repo.root)).toBe(MATH_GOOD.trim());
      const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "pass", problems: [] });
      const checklist = await git(["status", "--porcelain", "--", `${REQ}/checklists/build-S-1.yaml`], repo.root);
      expect(checklist).toBe(`?? ${REQ}/checklists/build-S-1.yaml`);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "landed", target: TARGET, level: "L0" });
      expect(await exists(worktree)).toBe(false);
      expect(await git(["branch", "--show-current"], repo.root)).toBe("main");
    });
  });

  it("REQ-004/S-6/AC-2 a green commit that edits a test breaks the commit order", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await chmod(join(worktree, RED_TEST_FILE), 0o644);
      await writeFile(join(worktree, RED_TEST_FILE), RED_TEST.replace("toBe(2)", "toBe(4)"));
      await mkdir(join(worktree, "packages/kernel/src"), { recursive: true });
      await writeFile(join(worktree, MATH_FILE), MATH_GOOD);
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", "feat(REQ-010/S-1): green"], worktree);
      const green = (await git(["rev-parse", "HEAD"], worktree)).slice(0, 7);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(`COMMIT_ORDER ${green} "feat(REQ-010/S-1): green" changes ${RED_TEST_FILE}`);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
    });
  });

  it("REQ-004/S-6/AC-3 a merge conflict becomes a defect and leaves the integration branch unchanged", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const other = join(repo.root, "..", "other");
      await git(["worktree", "add", "-q", other, INTEGRATION], repo.root);
      await mkdir(join(other, "packages/kernel/src"), { recursive: true });
      await writeFile(join(other, MATH_FILE), "export const double = 2;\n");
      await git(["add", "-A"], other);
      await git(["commit", "-q", "-m", "concurrent change"], other);
      await git(["worktree", "remove", "--force", other], repo.root);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(MATH_FILE);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "conflict", target: TARGET });
      expect(await git(["status", "--porcelain", "--", "packages"], repo.root)).toBe("");
    });
  });
});

describe("REQ-008/S-6 build checks at landing", () => {
  it("REQ-008/S-6/AC-5 the landing records the profile, forbidden pattern and source folder items", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const checklist = parse(await readFile(join(repo.root, REQ, "checklists", "build-S-1.yaml"), "utf8")) as { items: { id: string; state: string }[] };
      const states = Object.fromEntries(checklist.items.map((item) => [item.id, item.state]));
      expect(states).toMatchObject({ "profile-rules-pass": "covered", "no-forbidden-pattern": "covered", "sources-classified": "covered" });
      expect(states).not.toHaveProperty("typecheck-lint-clean");
      const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "pass", problems: [] });
    });
  });
});

const AT = "2026-12-07T10:00:00.000Z";
const DATA_FILE = "packages/kernel/src/data.txt";

/** Appends an alert record of the story that holds `detail`; returns its line number in `steps.jsonl`. */
async function appendAlert(root: string, detail: string): Promise<number> {
  await appendLine(root, STEPS, { at: AT, level: "L0", target: TARGET, step: "alert", detail });
  return (await jsonLines(root, STEPS)).length;
}

/** `redDone`, then a green commit that also writes `DATA_FILE`, which holds a NUL byte and `PLAIN_VALUE`. */
async function greenWithValue(repo: StoryRepo): Promise<void> {
  await redDone(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD, [DATA_FILE]: `a\0b\n${PLAIN_VALUE}\n` } }]);
  const green = await fx(["story", "green", TARGET], repo.root, fake.env);
  if (green.code !== 0) throw new Error(`green failed: ${green.stdout}${green.stderr}`);
}

/** `fx story land` exits 1 with `code` and `place`: nothing merged, no `landed` record, the worktree kept, no secret printed. */
async function expectNotLanded(repo: StoryRepo, code: string, place: string, env: Readonly<Record<string, string>> = {}): Promise<void> {
  const before = await git(["rev-parse", INTEGRATION], repo.root);
  const result = await fx(["story", "land", TARGET], repo.root, { GH_TOKEN: PLAIN_VALUE, ...env });
  const output = result.stdout + result.stderr;
  expect(result.code, output).toBe(1);
  expect(output).toContain(code);
  expect(output).toContain(place);
  for (const secret of [NPM_SECRET, PLAIN_VALUE]) expect(output).not.toContain(secret);
  expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
  expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
  expect(await exists(join(repo.worktrees, "REQ-010-S-1"))).toBe(true);
}

describe("REQ-057/S-1 a secret is never committed with the records", () => {
  it("REQ-057/S-1/AC-4 commitStateRecords refuses a new record line with a secret, not one the branch already holds", async () => {
    await withStoryRepo(async (repo) => {
      await git(["branch", INTEGRATION, "main"], repo.root);
      await appendAlert(repo.root, "nothing to hide");
      const line = await appendAlert(repo.root, NPM_SECRET);
      const before = await git(["rev-parse", INTEGRATION], repo.root);

      const refused = await commitStateRecords(repo.root, "REQ-010", "state(REQ-010): records");
      const problems = "problems" in refused ? refused.problems : [];
      expect(problems.map((item) => [item.code, item.path, item.line])).toEqual([["SECRET_FOUND", STEPS, line]]);
      expect(JSON.stringify(refused)).not.toContain(NPM_SECRET);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);

      const held = await commitOnBranch(repo.root, { [STEPS]: await readFile(join(repo.root, STEPS), "utf8") });
      await appendAlert(repo.root, "still nothing to hide");
      expect(await commitStateRecords(repo.root, "REQ-010", "state(REQ-010): records")).toMatchObject({ state: "committed" });
      expect(await git(["rev-parse", `${INTEGRATION}^`], repo.root)).toBe(held);
    });
  });

  it("REQ-057/S-1/AC-4 the landing refuses a secret in a record or in the story's diff, after an override too", async () => {
    const cases = [
      {
        prepare: async (repo: StoryRepo) => {
          await greenDone(repo);
          await appendAlert(repo.root, NPM_SECRET);
        },
        place: STEPS,
      },
      { prepare: greenWithValue, place: DATA_FILE },
    ];
    for (const { prepare, place } of cases) {
      await withStoryRepo(async (repo) => {
        await prepare(repo);
        await expectNotLanded(repo, "SECRET_FOUND", place);
        await appendLine(repo.root, ".factory/state/overrides.jsonl", {
          at: new Date().toISOString(),
          level: "L0",
          stage: "build",
          target: TARGET,
          by: "Ada",
          reason: "the finding is a false positive",
          previous_result: "fail",
          cause: "kernel",
          actor: "user",
        });
        await expectNotLanded(repo, "SECRET_FOUND", place);
      });
    }
  });

  it("REQ-057/S-1/AC-4 a malformed allow file stops the state commit and the landing, and a failed diff the landing", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      // In the main checkout only: the story's worktree has no such file.
      await mkdir(dirname(join(repo.root, ALLOW_FILE)), { recursive: true });
      await writeFile(join(repo.root, ALLOW_FILE), MALFORMED_ALLOW);
      const before = await git(["rev-parse", INTEGRATION], repo.root);

      const refused = await commitStateRecords(repo.root, "REQ-010", "state(REQ-010): records");
      expect("problems" in refused ? refused.problems.map((item) => [item.code, item.path]) : []).toEqual([["SECRET_ALLOW_INVALID", ALLOW_FILE]]);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);

      await expectNotLanded(repo, "SECRET_ALLOW_INVALID", ALLOW_FILE);

      // Without the allow file, a diff that git cannot make is refused too, never read as an empty one.
      await rm(join(repo.root, ALLOW_FILE));
      await expectNotLanded(repo, "SECRET_SCAN_FAILED", "the diff to scan could not be made", await failingGit(join(repo.root, "..", "fake-git"), "--no-textconv"));
    });
  });
});
