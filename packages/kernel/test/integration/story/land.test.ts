import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { commitStateRecords } from "../../../src/loop/state-commit.ts";
import { exists } from "../../../src/loop/util.ts";
import { ALLOW_FILE, MALFORMED_ALLOW, NPM_SECRET, PLAIN_VALUE } from "../../support/fake-secrets.ts";
import { failingGit, writingGit } from "../../support/failing-git.ts";
import { CI, CI_FILE, commitByHand, HOST_FOLDER, landRefused, NAME_OR_TAKE_OFF, named, TAKE_OFF, type Refused } from "../../support/hand-commits.ts";
import { commitOnBranch, RESTART_ARGS } from "../../support/integration-commit.ts";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, redDone, RED_TEST, RED_TEST_FILE, REQ, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const STORY_BRANCH = "fx/REQ-010/S-1";

describe("REQ-004/S-6 commit order check and landing", () => {
  it("REQ-004/S-6/AC-1 a clean story lands on the integration branch", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const env = await writingGit(join(repo.root, "..", "late-git"), "merge-tree", join(worktree, "note.md"), "written after the checks");
      const result = await fx(["story", "land", TARGET], repo.root, env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const kept = await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/REQ-010-S-1/"], repo.root);
      expect(result.stdout).toContain(kept);
      expect(await git(["show", `${kept}:note.md`], repo.root)).toBe("written after the checks");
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
      // The range names the scan of the landing alone: the build gate, which runs first, makes a diff of the story too.
      const scanned = `refs/heads/${INTEGRATION}...${await git(["rev-parse", STORY_BRANCH], repo.root)}`;
      await expectNotLanded(repo, "SECRET_SCAN_FAILED", "the diff to scan could not be made", await failingGit(join(repo.root, "..", "fake-git"), scanned));
    });
  });
});

const FIX = `feat(${TARGET}): review fix`;
const BY_HAND = "chore: by hand";
const FIXED = { [MATH_FILE]: `// fixed\n${MATH_GOOD}` };
const OUTSIDE = "outside what its author may write";

/** Green done, then one commit made by hand; the landing refuses it with one defect of `kind`, and a restart is then accepted. */
async function refusedAfter(subject: string, files: Readonly<Record<string, string>>, kind: string, env: Readonly<Record<string, string>> = {}): Promise<Refused & { readonly commit: string; readonly codes: readonly string[] }> {
  return withStoryRepo(async (repo) => {
    const commit = await commitByHand(await greenDone(repo), subject, files);
    const refused = await landRefused(repo, env);
    expect(refused.defects, refused.output).toMatchObject([{ kind }]);
    const problems = refused.defects[0]?.["problems"] as readonly { readonly code: string }[];
    const restart = await fx(RESTART_ARGS, repo.root);
    expect(restart.code, restart.stdout + restart.stderr).toBe(0);
    return { ...refused, commit, codes: problems.map((problem) => problem.code) };
  });
}

describe("REQ-078/S-2 a refused landing records a defect, and the story can restart", () => {
  it("REQ-078/S-2/AC-3 refuses the commits that change a path their author may not write, before the build gate", async () => {
    const mixed = await refusedAfter(FIX, { ...FIXED, ...CI }, "branch_moved");
    expect(mixed.output).toContain(`${named(mixed.commit, FIX)}changes ${CI_FILE}, ${OUTSIDE}${NAME_OR_TAKE_OFF}`);
    expect(mixed.gate).toEqual({ record: false, checklist: false });

    const support = "packages/kernel/test/support/person.ts";
    const person = await refusedAfter("test: by a person", { [support]: "export const person = 1;\n" }, "branch_moved");
    const line = `${named(person.commit, "test: by a person")}changes ${support}, ${OUTSIDE}${TAKE_OFF}`;
    expect(person.output).toContain(line);
    expect(person.output.indexOf("COMMIT_ORDER")).toBeGreaterThan(person.output.indexOf(line));

    const handoff = await refusedAfter(FIX, { ".fx/dispute.yaml": "format: 1\n" }, "branch_moved");
    expect(handoff.output).toContain(`${named(handoff.commit, FIX)}changes .fx/dispute.yaml, ${OUTSIDE}${NAME_OR_TAKE_OFF}`);
    expect(handoff.gate).toEqual({ record: false, checklist: false });
  });

  it("REQ-078/S-2/AC-3 records the refusal of the commit order as a moved branch, and the one of the tests alone as tampering", async () => {
    const order = await refusedAfter(FIX, { ...FIXED, [`${HOST_FOLDER}/person-helper.ts`]: "export const person = 1;\n" }, "branch_moved");
    expect(order.output).toContain("COMMIT_ORDER");
    expect(order.output).not.toContain("STORY_BRANCH_MOVED");
    expect(order.gate).toEqual({ record: true, checklist: true });

    const added = await refusedAfter(`test(${TARGET}): review`, { "packages/kernel/test/unit/added.test.ts": RED_TEST }, "test_tampering");
    expect(added.output).toContain("TEST_ADDED");
    for (const code of ["COMMIT_ORDER", "STORY_BRANCH_MOVED"]) expect(added.output).not.toContain(code);
    expect(added.gate).toEqual({ record: true, checklist: true });

    // git quotes a path with an accent unless it is asked not to: the order judges the path itself.
    const accent = await refusedAfter(FIX, { ...FIXED, [`${HOST_FOLDER}/hélper.ts`]: "export const person = 1;\n" }, "branch_moved");
    expect(accent.output).toContain("COMMIT_ORDER");
    expect(accent.output).not.toContain("STORY_BRANCH_MOVED");
    await withStoryRepo(async (repo) => {
      const red = await fakeClaude(join(repo.root, "..", "fake-red"), [{ write: { "packages/kernel/test/unit/méth.test.ts": RED_TEST } }]);
      const green = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      for (const [step, env] of [["start", {}], ["red", red.env], ["green", green.env], ["land", {}]] as const) {
        const result = await fx(["story", step, TARGET], repo.root, env);
        expect(result.code, step + result.stdout + result.stderr).toBe(0);
      }
    });
  });

  it("REQ-078/S-2/AC-3 records a failed check or a secret behind a commit made outside the loop, and no failed check without one", async () => {
    const outsideLoop = `was made outside the story loop${TAKE_OFF}`;
    const failed = await refusedAfter(BY_HAND, { [MATH_FILE]: MATH_GOOD.replace("n * 2", "n * 3") }, "branch_moved");
    expect(failed.output).toContain("story tests");
    expect(failed.output).toContain(`${named(failed.commit, BY_HAND)}${outsideLoop}`);
    expect(failed.codes.indexOf("STORY_BRANCH_MOVED")).toBe(failed.codes.length - 1);
    expect(failed.codes.length).toBeGreaterThan(1);

    // The value of the caller's own token: the rule SEC-001 of the gate does not know it, the scan of the landing does.
    const secret = await refusedAfter(BY_HAND, { "packages/kernel/src/token.ts": `export const token = "${PLAIN_VALUE}";\n` }, "branch_moved", { GH_TOKEN: PLAIN_VALUE });
    expect(secret.output).toContain("SECRET_FOUND");
    expect(secret.output).toContain(`${named(secret.commit, BY_HAND)}${outsideLoop}`);
    expect(secret.output + JSON.stringify(secret.defects)).not.toContain(PLAIN_VALUE);

    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const profile = join(repo.root, ".factory/profiles/node-ts.yaml");
      await writeFile(profile, (await readFile(profile, "utf8")).replace("rules:\n", 'rules:\n  - { id: CODE-009, check: "false" }\n'));
      const { output, defects } = await landRefused(repo);
      expect(output).toContain("CODE-009");
      expect(output).not.toContain("STORY_BRANCH_MOVED");
      expect(defects).toEqual([]);
    });

    // A token in the subject of a refused commit stays out of the records: the story lands once the commit is taken off.
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await commitByHand(worktree, `chore: use ${NPM_SECRET}`, CI);
      expect((await landRefused(repo)).defects).toMatchObject([{ kind: "branch_moved" }]);
      await git(["reset", "-q", "--hard", "HEAD~1"], worktree);
      const retry = await fx(["story", "retry", TARGET, "--reason", "the commit was taken off", "--cause", "code"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const land = await fx(["story", "land", TARGET], repo.root);
      expect(land.code, land.stdout + land.stderr).toBe(0);
    });
  });
});
