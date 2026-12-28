import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeGh, type FakeGh, type Pull } from "../../support/fake-gh.ts";
import { failingGit } from "../../support/failing-git.ts";
import { GITHUB_SECRET, PLAIN_VALUE } from "../../support/fake-secrets.ts";
import { linesOf, onCall, scriptedGit } from "../../support/origin-repo.ts";
import { run } from "../../support/temp-workspace.ts";
import { commitFile } from "../../support/schedule-world.ts";
import { tableEnv } from "../../support/signals.ts";
import { changedPaths, commitOnto, mergeOnto, setBranch, stateFiles, tipOf, type TreeEdit } from "../../support/state-branch.ts";
import { appendLine, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, STEPS, STORY, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const URL = "https://example.test/pr/1";
const AT = "2026-12-07T10:00:00.000Z";
const SQUARE_FILE = "packages/kernel/src/square.ts";
const SQUARE_GOOD = "export function square(n: number): number { return n * n; }\n";

/** The acceptance checklist of REQ-010: the four items covered, anchored to the request's stories. */
const ACCEPTANCE: Readonly<Record<string, string>> = {
  [`${REQ}/checklists/acceptance.yaml`]: [
    "format: 1",
    "stage: acceptance",
    "target: REQ-010",
    "items:",
    ...["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"].flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`]),
  ].join("\n") + "\n",
};

/** Gives the main checkout a bare `origin` holding `main` only; returns its path. */
async function bareOrigin(repo: StoryRepo): Promise<string> {
  const bare = join(repo.root, "..", "origin.git");
  await git(["init", "-q", "--bare", "-b", "main", bare], repo.root);
  await git(["remote", "add", "origin", bare], repo.root);
  await git(["push", "-q", "origin", "main"], repo.root);
  return bare;
}

/** Lands both stories of REQ-010 on its integration branch, one `land(<target>)` commit each; returns the tip. */
async function landBoth(repo: StoryRepo): Promise<string> {
  const build = join(repo.root, "..", "build");
  await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
  for (const [target, path, text] of [
    ["REQ-010/S-1", MATH_FILE, MATH_GOOD],
    ["REQ-010/S-2", SQUARE_FILE, SQUARE_GOOD],
  ] as const) {
    await writeFile(join(build, path), text);
    await git(["add", "-A"], build);
    await git(["commit", "-q", "-m", `land(${target})`], build);
    await appendLine(repo.root, STEPS, { at: AT, level: "L0", target, step: "landed" });
  }
  await git(["worktree", "remove", "--force", build], repo.root);
  return git(["rev-parse", INTEGRATION], repo.root);
}

/** Adds a commit to the integration branch whose message mentions `land(REQ-010/S-1)`; returns the new tip. */
async function followUp(repo: StoryRepo): Promise<string> {
  const build = join(repo.root, "..", "follow-up");
  await git(["worktree", "add", "-q", build, INTEGRATION], repo.root);
  await writeFile(join(build, "NOTES.md"), "follow-up\n");
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "fix: follow-up", "-m", "Repairs a defect left by land(REQ-010/S-1)."], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  return git(["rev-parse", INTEGRATION], repo.root);
}

async function checked(repo: StoryRepo, head: string, result: "pass" | "fail"): Promise<void> {
  const ok = result === "pass";
  await appendLine(repo.root, STEPS, {
    at: AT,
    level: "L0",
    target: "REQ-010",
    step: "request_checked",
    head,
    result,
    checks: [
      { name: "unit tests", ok },
      { name: "coverage", ok: true },
    ],
  });
}

/** Records a passing acceptance gate of REQ-010 with `fx gate acceptance`. */
async function accepted(repo: StoryRepo): Promise<void> {
  const gate = await fx(["gate", "acceptance", "REQ-010"], repo.root);
  if (gate.code !== 0) throw new Error(`acceptance gate failed: ${gate.stdout}${gate.stderr}`);
}

/** The branch on `origin` is the local one: `head`, then the state commit that records the pull request (REQ-074/S-8/AC-6). */
async function expectPushed(repo: StoryRepo, bare: string, head: string): Promise<void> {
  const tip = await git(["rev-parse", `refs/heads/${INTEGRATION}`], repo.root);
  expect(await originBranch(bare)).toBe(tip);
  expect(await git(["rev-parse", `${tip}^`], repo.root)).toBe(head);
}

async function originBranch(bare: string): Promise<string | null> {
  // `--git-dir` names the bare repository: a git configured with `safe.bareRepository=explicit` (the desktop terminal's environment) refuses one found from the working folder.
  const result = await run("git", ["--git-dir", bare, "rev-parse", "--verify", "-q", `refs/heads/${INTEGRATION}`], bare);
  return result.code === 0 ? result.stdout.trim() : null;
}

function lines(text: string): string[] {
  return text.split("\n");
}

describe("REQ-022/S-4 fx request pr", () => {
  it("REQ-022/S-4/AC-2 pushes the integration branch, opens the PR and records it", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      await accepted(repo);
      const gh = await fakeGh(join(repo.root, "..", "fake gh"), `Creating pull request...\n${URL}`);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain(URL);
      await expectPushed(repo, bare, head);
      const calls = await gh.creates();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.slice(0, 8)).toEqual(["pr", "create", "--base", "main", "--head", INTEGRATION, "--title", "REQ-010 Arithmetic"]);
      expect(calls[0]).toContain("--body-file");
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ target: "REQ-010", step: "pr_opened", head, url: URL });
    }, ACCEPTANCE);
  });

  it("REQ-022/S-4/AC-2 a failed gh call reports PR_FAILED and records nothing", async () => {
    await withStoryRepo(async (repo) => {
      await bareOrigin(repo);
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      await accepted(repo);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), "GraphQL: could not create the pull request", 1);
      const before = await jsonLines(repo.root, STEPS);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("PR_FAILED");
      expect(result.stdout + result.stderr).toContain("could not create the pull request");
      expect(await jsonLines(repo.root, STEPS)).toEqual(before);
    }, ACCEPTANCE);
  });

  it("REQ-022/S-4/AC-2 a gh call that prints no URL reports PR_FAILED and records nothing", async () => {
    await withStoryRepo(async (repo) => {
      await bareOrigin(repo);
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      await accepted(repo);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), "");
      const before = await jsonLines(repo.root, STEPS);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("PR_FAILED");
      expect(await jsonLines(repo.root, STEPS)).toEqual(before);
    }, ACCEPTANCE);
  });

  it("REQ-022/S-4/AC-1 cites each story's land commit, not a later commit that mentions it", async () => {
    await withStoryRepo(async (repo) => {
      await bareOrigin(repo);
      await landBoth(repo);
      const land = await git(["rev-parse", "--short", `${INTEGRATION}~1`], repo.root);
      const head = await followUp(repo);
      await checked(repo, head, "pass");
      await accepted(repo);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(await gh.body())).toContain(`| REQ-010/S-1 | Double and half | ${land} |`);
    }, ACCEPTANCE);
  });

  it("REQ-022/S-4/AC-3 a failed request check refuses the PR and pushes nothing", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      await checked(repo, head, "fail");
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REQUEST_NOT_CHECKED");
      expect(await gh.calls()).toEqual([]);
      expect(await originBranch(bare)).toBeNull();
    });
  });

  it("REQ-022/S-4/AC-3 a passing check of an older head refuses the PR and pushes nothing", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const head = await landBoth(repo);
      const older = await git(["rev-parse", `${head}~1`], repo.root);
      await checked(repo, older, "pass");
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REQUEST_NOT_CHECKED");
      expect(await gh.calls()).toEqual([]);
      expect(await originBranch(bare)).toBeNull();
    });
  });
});

describe("REQ-029/S-2 fx request pr lists what fix rounds changed in the tests", () => {
  it("REQ-029/S-2/AC-9 passes the review_red records' changed tests and support files to the body", async () => {
    await withStoryRepo(async (repo) => {
      await bareOrigin(repo);
      await appendLine(repo.root, STEPS, {
        at: AT,
        level: "L0",
        target: "REQ-010/S-1",
        step: "review_red",
        changedTests: [{ file: "packages/kernel/test/unit/math.test.ts", title: "REQ-010/S-1/AC-2 halves" }],
        supportChanged: ["packages/kernel/test/support/data.ts"],
      });
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      await accepted(repo);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const body = lines(await gh.body());
      const tests = body.indexOf("### Existing tests changed by fix rounds");
      const support = body.indexOf("### Test support changed in fix rounds");
      const testLine = body.indexOf('- REQ-010/S-1: packages/kernel/test/unit/math.test.ts "REQ-010/S-1/AC-2 halves"');
      const supportLine = body.indexOf("- REQ-010/S-1: packages/kernel/test/support/data.ts");
      expect(tests).toBeGreaterThanOrEqual(0);
      expect(testLine).toBeGreaterThan(tests);
      expect(support).toBeGreaterThan(testLine);
      expect(supportLine).toBeGreaterThan(support);
    }, ACCEPTANCE);
  });
});

describe("REQ-027/S-4 fx request pr needs a valid acceptance gate", () => {
  it("REQ-027/S-4/AC-2 refuses the PR without the acceptance gate, then opens it once the gate passed", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);

      const refused = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.stdout + refused.stderr).toContain("REQUEST_NOT_ACCEPTED");
      expect(await gh.calls()).toEqual([]);
      expect(await originBranch(bare)).toBeNull();

      const gate = await fx(["gate", "acceptance", "REQ-010"], repo.root);
      expect(gate.code, gate.stdout + gate.stderr).toBe(0);

      const opened = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(opened.code, opened.stdout + opened.stderr).toBe(0);
      expect(lines(opened.stdout)).toContain(URL);
      expect(await gh.creates()).toHaveLength(1);
    }, ACCEPTANCE);
  });

  it("REQ-027/S-4/AC-3 a story changed after the acceptance gate refuses the PR and pushes nothing", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const head = await landBoth(repo);
      await checked(repo, head, "pass");
      await accepted(repo);
      const story = join(repo.root, REQ, "stories", "S-2.md");
      await writeFile(story, (await readFile(story, "utf8")) + "\nA changed line.\n");
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);

      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REQUEST_NOT_ACCEPTED");
      expect(await gh.calls()).toEqual([]);
      expect(await originBranch(bare)).toBeNull();
    }, ACCEPTANCE);
  });
});

const GATES = ".factory/state/gates.jsonl";

/**
 * Lands both stories at `t0`, records a passing check at `t0` and the acceptance gate, then commits the
 * main checkout's whole `.factory/state/*.jsonl` in one state-only commit `t` on top of `t0`.
 */
async function checkedThenStateCommit(repo: StoryRepo): Promise<{ t0: string; t: string; state: Record<string, string> }> {
  const t0 = await landBoth(repo);
  await checked(repo, t0, "pass");
  await accepted(repo);
  const state = await stateFiles(repo.root);
  const t = await commitOnto(repo.root, t0, state, `state(REQ-010): request check pass at ${t0.slice(0, 7)}`);
  await setBranch(repo.root, INTEGRATION, t);
  return { t0, t, state };
}

function prOpened(records: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return records.filter((record) => record["step"] === "pr_opened");
}

describe("REQ-034/S-1 fx request pr on a tip that holds the check", () => {
  it("REQ-034/S-1/AC-5 opens the PR on a state-only commit after the checked tip, commits pr_opened, then reports it", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const { t } = await checkedThenStateCommit(repo);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);

      const first = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(first.code, first.stdout + first.stderr).toBe(0);
      expect(lines(first.stdout)).toContain(URL);
      await expectPushed(repo, bare, t);
      const opened = prOpened(await jsonLines(repo.root, STEPS));
      expect(opened).toHaveLength(1);
      expect(opened[0]).toMatchObject({ target: "REQ-010", head: t, url: URL });
      const { tip, parent, subject } = await tipOf(repo.root, INTEGRATION);
      expect(parent).toBe(t);
      expect(subject).toBe(`state(REQ-010): pr opened at ${t.slice(0, 7)}`);
      expect(await changedPaths(repo.root, tip)).toEqual([`M\t${STEPS}`]);
      expect(first.stdout).toContain(`state committed: ${tip.slice(0, 7)}`);
      expect(first.stdout).not.toContain("not pushed");

      const before = await readFile(join(repo.root, STEPS), "utf8");
      const second = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      expect(lines(second.stdout)).toContain(`already opened: ${URL}`);
      expect(await readFile(join(repo.root, STEPS), "utf8")).toBe(before);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(tip);
    }, ACCEPTANCE);
  });

  it("REQ-034/S-1/AC-5 a commit that is not an append to state files after the check refuses the PR, the state-only tip opens it", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await bareOrigin(repo);
      const { t, state } = await checkedThenStateCommit(repo);
      const steps = state[STEPS] ?? "";
      const rewritten = steps.replace('"level":"L0"', '"level":"L1"');
      expect(rewritten).not.toBe(steps);
      const cases: Record<string, Record<string, TreeEdit>> = {
        "a source change": { "packages/kernel/src/index.ts": 'export const name = "changed";\n' },
        "a deleted state file": { [STEPS]: null },
        "a rewritten line": { [STEPS]: rewritten },
        "a state file turned into a symlink": { [GATES]: { symlink: "steps.jsonl" } },
      };
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      for (const [name, edits] of Object.entries(cases)) {
        const tip = await commitOnto(repo.root, t, edits, `after the check: ${name}`);
        await setBranch(repo.root, INTEGRATION, tip);
        const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
        expect(result.code, `${name}: ${result.stdout}${result.stderr}`).toBe(1);
        expect(result.stdout + result.stderr, name).toContain("REQUEST_NOT_CHECKED");
        expect(await gh.calls(), name).toEqual([]);
        expect(await originBranch(bare), name).toBeNull();
        expect(prOpened(await jsonLines(repo.root, STEPS)), name).toEqual([]);
        expect(await git(["rev-parse", INTEGRATION], repo.root), name).toBe(tip);
      }

      // Without the commit after the state-only one, the same repository opens the PR.
      await setBranch(repo.root, INTEGRATION, t);
      const opened = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(opened.code, opened.stdout + opened.stderr).toBe(0);
      await expectPushed(repo, bare, t);
    }, ACCEPTANCE);
  });
});

/** Gives the integration branch one more commit writing `files`; returns its tip, read by full ref name. */
async function branchCommit(repo: StoryRepo, files: Readonly<Record<string, string>>): Promise<string> {
  const build = join(repo.root, "..", "extra");
  await git(["worktree", "add", "-q", build, INTEGRATION], repo.root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(build, path)), { recursive: true });
    await writeFile(join(build, path), text);
  }
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "extra commit"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  return git(["rev-parse", `refs/heads/${INTEGRATION}`], repo.root);
}

/** A bare origin, both stories landed, one more commit writing `files`, checked and accepted on that commit. */
async function readyBranch(repo: StoryRepo, files: Readonly<Record<string, string>>): Promise<{ bare: string; head: string }> {
  const bare = await bareOrigin(repo);
  await landBoth(repo);
  const head = await branchCommit(repo, files);
  await checked(repo, head, "pass");
  await accepted(repo);
  return { bare, head };
}

/** `fx request pr` exits 1 with `code` and `message`, pushes nothing, calls no `gh` and records no `pr_opened`. */
async function expectNoPr(repo: StoryRepo, bare: string, message: string, code = "PR_WORKFLOWS"): Promise<void> {
  const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
  const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(result.stdout + result.stderr).toContain(code);
  expect(result.stdout + result.stderr).toContain(message);
  expect(await originBranch(bare)).toBeNull();
  expect(await gh.calls()).toEqual([]);
  expect(prOpened(await jsonLines(repo.root, STEPS))).toEqual([]);
}

/** Gives origin's `main`, or its `branch`, one more commit writing `text` at `path`, from another clone. */
async function advanceMain(repo: StoryRepo, bare: string, path: string, text: string, branch = "main"): Promise<void> {
  const other = join(repo.root, "..", "other");
  await git(["clone", "-q", "-b", branch, bare, other], repo.root);
  await mkdir(dirname(join(other, path)), { recursive: true });
  await writeFile(join(other, path), text);
  await git(["add", "-A"], other);
  await git(["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", `a commit on ${branch}`], other);
  await git(["push", "-q", "origin", `HEAD:refs/heads/${branch}`], other);
}

const workflowsMessage = (path: string): string => `${path} changes a file under .github/; needs the user`;

describe("REQ-048/S-5 fx request pr pushes no branch that changes a file under .github/", () => {
  it("REQ-048/S-5/AC-13 refuses a branch that adds a workflow or an action, pushing nothing", async () => {
    for (const path of [".github/workflows/x.yml", ".github/actions/a/action.yml"]) {
      await withStoryRepo(async (repo) => {
        const { bare } = await readyBranch(repo, { [path]: "name: x\n" });
        await expectNoPr(repo, bare, workflowsMessage(path));
      }, ACCEPTANCE);
    }
  });

  it("REQ-048/S-5/AC-13 pushes a branch that changes no file under .github/ by its sha, beside a tag of the same name", async () => {
    await withStoryRepo(async (repo) => {
      const { bare, head } = await readyBranch(repo, { "NOTES.md": "notes\n" });
      await git(["tag", INTEGRATION, "main"], repo.root);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      await expectPushed(repo, bare, head);
      expect(head).not.toBe(await git(["rev-parse", "refs/heads/main"], repo.root));
    }, ACCEPTANCE);
  });

  it("REQ-048/S-5/AC-13 refuses when origin cannot be fetched, pushing nothing", async () => {
    await withStoryRepo(async (repo) => {
      const { bare, head } = await readyBranch(repo, { "NOTES.md": "notes\n" });
      await git(["remote", "set-url", "origin", join(repo.root, "..", "no-such-origin")], repo.root);
      await expectNoPr(repo, bare, `cannot compare ${head} with refs/remotes/origin/main; needs the user`);
    }, ACCEPTANCE);
  });

  it("REQ-048/S-5/AC-13 compares with origin's main as fetched now, so a workflow main gained since is refused", async () => {
    await withStoryRepo(async (repo) => {
      const { bare } = await readyBranch(repo, { "NOTES.md": "notes\n" });
      await advanceMain(repo, bare, ".github/workflows/y.yml", "name: y\n");
      await expectNoPr(repo, bare, workflowsMessage(".github/workflows/y.yml"));
    }, ACCEPTANCE);
  });
});

const DATA_FILE = "packages/kernel/src/data.txt";

/** `readyBranch` with two commits after the landings: one writes `text` in `DATA_FILE`, the later one removes it. */
async function removedLater(repo: StoryRepo, text: string): Promise<string> {
  const bare = await bareOrigin(repo);
  await landBoth(repo);
  await branchCommit(repo, { [DATA_FILE]: text });
  const head = await branchCommit(repo, { [DATA_FILE]: "a\0b\n" });
  await checked(repo, head, "pass");
  await accepted(repo);
  return bare;
}

/** `fx request pr` exits 1 with `code` and `place`, prints no secret, pushes nothing, calls no `gh` and records no `pr_opened`. */
async function expectScanned(repo: StoryRepo, bare: string, code: string, place: string, env: Readonly<Record<string, string>> = {}): Promise<void> {
  const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
  const result = await fx(["request", "pr", "REQ-010"], repo.root, { ...gh.env, GH_TOKEN: PLAIN_VALUE, ...env });
  const output = result.stdout + result.stderr;
  expect(result.code, output).toBe(1);
  expect(output).toContain(code);
  expect(output).toContain(place);
  for (const secret of [GITHUB_SECRET, PLAIN_VALUE]) expect(output).not.toContain(secret);
  expect(await originBranch(bare)).toBeNull();
  expect(await gh.calls()).toEqual([]);
  expect(prOpened(await jsonLines(repo.root, STEPS))).toEqual([]);
}

describe("REQ-057/S-1 fx request pr publishes no secret", () => {
  it("REQ-057/S-1/AC-5 refuses a secret in the title or in the body before the push", async () => {
    const request = `${REQ}/request.md`;
    const cases = [
      { place: "pull request title", path: request, text: (PROJECT_FILES[request] ?? "").replace("title: Arithmetic", `title: Arithmetic ${GITHUB_SECRET}`) },
      { place: "pull request body", path: STORY, text: (PROJECT_FILES[STORY] ?? "").replace("title: Double and half", `title: Double ${PLAIN_VALUE}`) },
    ];
    for (const { place, path, text } of cases) {
      expect(text).not.toBe(PROJECT_FILES[path]);
      await withStoryRepo(async (repo) => {
        const { bare } = await readyBranch(repo, { "NOTES.md": "notes\n" });
        await expectScanned(repo, bare, "SECRET_FOUND", place);
      }, { ...ACCEPTANCE, [path]: text });
    }
  });

  it("REQ-057/S-1/AC-5 refuses a branch whose history holds a secret removed later, or a commit git cannot diff", async () => {
    await withStoryRepo(async (repo) => {
      const bare = await removedLater(repo, `a\0b\n${PLAIN_VALUE}\n`);
      await expectScanned(repo, bare, "SECRET_FOUND", DATA_FILE);
    }, ACCEPTANCE);

    await withStoryRepo(async (repo) => {
      const bare = await removedLater(repo, "a\0b\nno secret here\n");
      const blob = await git(["rev-parse", `refs/heads/${INTEGRATION}~1:${DATA_FILE}`], repo.root);
      await rm(join(repo.root, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
      await expectScanned(repo, bare, "SECRET_SCAN_FAILED", "");
    }, ACCEPTANCE);

    await withStoryRepo(async (repo) => {
      const { bare } = await readyBranch(repo, { "NOTES.md": "notes\n" });
      await expectScanned(repo, bare, "SECRET_SCAN_FAILED", "the commits to push could not be listed", await failingGit(join(repo.root, "..", "fake-git"), "rev-list"));
    }, ACCEPTANCE);
  });
});

const LOCKFILE = "pnpm-lock.yaml";

/** A pnpm lockfile text with these keys of `packages`. */
function lockfile(keys: readonly string[]): string {
  return ["lockfileVersion: '9.0'", "", "packages:", "", ...keys.flatMap((key) => [`  ${key}:`, "    resolution: {integrity: sha512-x}", ""])].join("\n");
}

describe("REQ-057/S-2 fx request pr shows the dependencies the branch adds", () => {
  it("REQ-057/S-2/AC-5 lists the package added since the merge base, even when main gained it too", async () => {
    await withStoryRepo(async (repo) => {
      const added = lockfile(["alpha@1.0.0", "left-pad@1.3.0"]);
      const { bare, head } = await readyBranch(repo, { [LOCKFILE]: added });
      await advanceMain(repo, bare, LOCKFILE, added);
      const gh = await fakeGh(join(repo.root, "..", "fake-gh"), URL);
      const result = await fx(["request", "pr", "REQ-010"], repo.root, gh.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      await expectPushed(repo, bare, head);
      const body = lines(await gh.body());
      const section = body.indexOf("### Dependencies added to the lockfile");
      expect(section).toBeGreaterThanOrEqual(0);
      expect(body.indexOf("- `left-pad` 1.3.0 (new)")).toBeGreaterThan(section);
      expect(body.filter((line) => line.includes("`alpha`"))).toEqual([]);
    }, { ...ACCEPTANCE, [LOCKFILE]: lockfile(["alpha@1.0.0"]) });
  });

  it("REQ-057/S-2/AC-5 refuses a tip whose lockfile is not a lockfile, pushing nothing", async () => {
    await withStoryRepo(async (repo) => {
      const { bare } = await readyBranch(repo, { [LOCKFILE]: "not a lockfile\n" });
      await expectNoPr(repo, bare, "PR_LOCKFILE", "PR_LOCKFILE");
    }, { ...ACCEPTANCE, [LOCKFILE]: lockfile(["alpha@1.0.0"]) });
  });
});

const OTHER_URL = "https://example.test/pr/2";

/** An open pull request of this repository, from the integration branch to `main`, at `head`. */
function pull(head: string, fields: Partial<Pull> = {}): Pull {
  return { number: 1, url: OTHER_URL, state: "OPEN", headRefName: INTEGRATION, baseRefName: "main", headRefOid: head, isCrossRepository: false, late: 0, ...fields };
}

interface Ready {
  readonly repo: StoryRepo;
  readonly bare: string;
  readonly head: string;
}

/** Runs `fn` with a request ready for its pull request, whose branch `origin` does not have. */
function withReady(fn: (ready: Ready) => Promise<void>): Promise<void> {
  return withStoryRepo(async (repo) => fn({ repo, ...(await readyBranch(repo, { "NOTES.md": "notes\n" })) }), ACCEPTANCE);
}

function ghOf({ repo }: Ready, pulls: readonly Pull[] = []): Promise<FakeGh> {
  return fakeGh(join(repo.root, "..", "fake-gh"), URL, 0, pulls);
}

async function openPr(repo: StoryRepo, gh: FakeGh, code: number, what = "", env: Readonly<Record<string, string>> = {}): Promise<string> {
  const result = await fx(["request", "pr", "REQ-010"], repo.root, { ...gh.env, ...env });
  expect(result.code, `${what}: ${result.stdout}${result.stderr}`).toBe(code);
  return result.stdout + result.stderr;
}

async function openedRecords(repo: StoryRepo): Promise<{ head: unknown; url: unknown }[]> {
  return prOpened(await jsonLines(repo.root, STEPS)).map((record) => ({ head: record["head"], url: record["url"] }));
}

function localBranch(repo: StoryRepo): Promise<string> {
  return git(["rev-parse", `refs/heads/${INTEGRATION}`], repo.root);
}

describe("fx request pr when GitHub already has a pull request", () => {
  it("REQ-074/S-8/AC-5 adopts the one at our head, also when GitHub answers late, and creates one beside a fork's or a closed one", async () => {
    const cases = [
      { what: "at our head", pushed: "head", fields: {}, creates: 0, url: OTHER_URL },
      { what: "our head only at the second look", pushed: "older", fields: { late: 1 }, creates: 0, url: OTHER_URL },
      { what: "of a fork", pushed: "none", fields: { isCrossRepository: true }, creates: 1, url: URL },
      { what: "closed", pushed: "none", fields: { state: "CLOSED" }, creates: 1, url: URL },
    ] as const;
    for (const { what, pushed, fields, creates, url } of cases) {
      await withReady(async (ready) => {
        const { repo, bare, head } = ready;
        const at = pushed === "older" ? await git(["rev-parse", `${head}~1`], repo.root) : head;
        if (pushed !== "none") await git(["push", "-q", "origin", `${at}:refs/heads/${INTEGRATION}`], repo.root);
        const gh = await ghOf(ready, [pull(at, fields)]);

        expect(await openPr(repo, gh, 0, what), what).toContain(url);

        expect(await gh.creates(), what).toHaveLength(creates);
        expect(await openedRecords(repo), what).toEqual([{ head, url }]);
        await expectPushed(repo, bare, head);
      });
    }
  });

  it("REQ-074/S-8/AC-5 one merged at our head is printed, and nothing is pushed, created or recorded", async () => {
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const gh = await ghOf(ready, [pull(head, { state: "MERGED" })]);
      const before = await stateFiles(repo.root);

      expect(await openPr(repo, gh, 0)).toContain(OTHER_URL);

      expect(await gh.creates()).toEqual([]);
      expect(await originBranch(bare)).toBeNull();
      expect(await stateFiles(repo.root)).toEqual(before);
      expect(await localBranch(repo)).toBe(head);
    });
  });

  it("REQ-074/S-8/AC-5 one that stays at another head, and two, are refused with their URLs and record nothing", { timeout: 120_000 }, async () => {
    const third = "https://example.test/pr/3";
    const cases = [
      { what: "another head", make: (older: string) => [pull(older, { late: 1000 })], urls: [OTHER_URL] },
      { what: "two", make: (_older: string, head: string) => [pull(head), pull(head, { number: 2, url: third })], urls: [OTHER_URL, third] },
    ];
    for (const { what, make, urls } of cases) {
      await withReady(async (ready) => {
        const { repo, head } = ready;
        const gh = await ghOf(ready, make(await git(["rev-parse", `${head}~1`], repo.root), head));

        const said = await openPr(repo, gh, 1, what);

        expect(said, what).toContain("PR_EXISTS");
        for (const url of urls) expect(said, what).toContain(url);
        expect(await gh.creates(), what).toEqual([]);
        expect(await openedRecords(repo), what).toEqual([]);
        expect(await localBranch(repo), what).toBe(head);
      });
    }

    // The recorded one was closed, and a story changed since the acceptance: the refusal comes before the push.
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const gh = await ghOf(ready, [pull(head, { state: "CLOSED" })]);
      await appendLine(repo.root, STEPS, { at: AT, level: "L0", target: "REQ-010", step: "pr_opened", head, url: OTHER_URL });
      await writeFile(join(repo.root, STORY), `${PROJECT_FILES[STORY] ?? ""}\nA changed line.\n`);

      expect(await openPr(repo, gh, 1, "closed, and not accepted")).toContain("REQUEST_NOT_ACCEPTED");

      expect(await originBranch(bare)).toBeNull();
      expect(await gh.creates()).toEqual([]);
      expect(await openedRecords(repo)).toEqual([{ head, url: OTHER_URL }]);
    });
  });
});

const PUSH = '*" push "*';

/** `fx request pr` whose second push fails: the pull request exists, its record is only here. */
async function recordNotPushed(ready: Ready): Promise<FakeGh> {
  const { repo, bare, head } = ready;
  const gh = await ghOf(ready);
  const pushes = join(repo.root, "..", "pushes");
  const env = await scriptedGit(join(repo.root, "..", "push-git"), { before: onCall(PUSH, `echo x >> '${pushes}'; [ "$(wc -l < '${pushes}')" -eq 2 ] && { echo 'push refused' >&2; exit 1; }`) });
  expect(await openPr(repo, gh, 1, "the second push fails", env)).toContain("PR_RECORD_NOT_PUSHED");
  expect(linesOf(await readFile(pushes, "utf8"))).toHaveLength(2);
  expect(await originBranch(bare)).toBe(head);
  expect(await openedRecords(repo)).toEqual([{ head, url: URL }]);
  return gh;
}

/** Merges the pull requests on GitHub: `main` of `origin` becomes a merge of what `origin` has of the branch. */
async function mergeOnGitHub(repo: StoryRepo, bare: string, gh: FakeGh): Promise<void> {
  const [main, branch] = [await git(["rev-parse", "refs/heads/main"], repo.root), (await originBranch(bare)) ?? ""];
  const merge = await mergeOnto(repo.root, main, branch, "Merge pull request #1");
  await git(["push", "-q", "origin", `${merge}:refs/heads/main`], repo.root);
  await gh.mergeAll();
}

/** The environment of a `gh` that points the integration branch at `commit`, as another command would, before it creates a pull request. */
async function movingGh(repo: StoryRepo, gh: FakeGh, commit: string): Promise<Record<string, string>> {
  const bin = join(repo.root, "..", "moving-gh");
  const move = `[ "$2" = create ] && git -C '${repo.root}' update-ref refs/heads/${INTEGRATION} ${commit}`;
  await writeFile(bin, `#!/bin/sh\n${move}\nexec '${gh.env["FX_GH_BIN"] ?? ""}' "$@"\n`, { mode: 0o755 });
  return { FX_GH_BIN: bin };
}

describe("fx request pr pushes the record of the pull request", () => {
  it("REQ-074/S-8/AC-6 origin has the pr_opened record and the same head as the local branch", async () => {
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      await openPr(repo, await ghOf(ready), 0);

      await expectPushed(repo, bare, head);
      const pushed = await git(["--git-dir", bare, "show", `refs/heads/${INTEGRATION}:${STEPS}`], bare);
      const records = prOpened(linesOf(pushed).map((line) => JSON.parse(line) as Record<string, unknown>));
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ target: "REQ-010", head, url: URL });
    });

    // Another command moves the branch while `gh` creates the pull request: its commit was never checked, so it stays here.
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const gh = await ghOf(ready);
      const moved = await commitOnto(repo.root, head, { ".github/workflows/new.yml": "name: x\n", "leak.txt": `${GITHUB_SECRET}\n` }, "another command");
      const result = await fx(["request", "pr", "REQ-010"], repo.root, await movingGh(repo, gh, moved));

      expect(await gh.creates()).toHaveLength(1);
      expect(await git(["merge-base", "--is-ancestor", moved, INTEGRATION], repo.root)).toBe("");
      const pushed = await git(["--git-dir", bare, "rev-list", `refs/heads/${INTEGRATION}`], bare);
      expect(lines(pushed), result.stdout + result.stderr).not.toContain(moved);
      expect(result.code, result.stdout + result.stderr).toBe(1);
    });
  });

  it("REQ-074/S-8/AC-6 when the second push fails the exit is 1, and the next run finishes it with one pull request and one record", async () => {
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const gh = await recordNotPushed(ready);

      expect(await openPr(repo, gh, 0, "again")).toContain(URL);

      await expectPushed(repo, bare, head);
      expect(await gh.creates()).toHaveLength(1);
      expect(await openedRecords(repo)).toEqual([{ head, url: URL }]);
    });

    // A person has the branch checked out: the record cannot be committed, so it cannot reach `origin` either.
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const gh = await ghOf(ready);
      const build = join(repo.root, "..", "checked-out");
      await git(["worktree", "add", "-q", build, INTEGRATION], repo.root);
      await openPr(repo, gh, 1, "the branch is checked out");

      await git(["worktree", "remove", "--force", build], repo.root);
      expect(await openPr(repo, gh, 0, "no longer checked out")).toContain(URL);

      await expectPushed(repo, bare, head);
      expect(await gh.creates()).toHaveLength(1);
      expect(await openedRecords(repo)).toEqual([{ head, url: URL }]);
    });
  });

  it("REQ-074/S-8/AC-6 merged after the first run alone, the request is delivered, and the command creates no other pull request", async () => {
    await withReady(async (ready) => {
      const { repo, bare } = ready;
      const gh = await recordNotPushed(ready);
      await mergeOnGitHub(repo, bare, gh);
      const sync = await fx(["state", "sync"], repo.root, tableEnv());
      expect(sync.code, sync.stdout + sync.stderr).toBe(0);

      const plan = await fx(["--json", "schedule", "plan"], repo.root);
      expect(plan.code, plan.stdout + plan.stderr).toBe(0);
      expect((JSON.parse(plan.stdout) as { delivered: unknown }).delivered).toEqual(["REQ-010"]);

      expect(await openPr(repo, gh, 0, "after the merge")).toContain(URL);
      expect(await gh.creates()).toHaveLength(1);
      expect(await openedRecords(repo)).toHaveLength(1);
    });
  });
});

/** A recorded pull request, then a commit on `main`, a sync, and a check and an acceptance of the new head. */
async function syncedAfterPr(ready: Ready): Promise<{ gh: FakeGh; synced: string }> {
  const { repo } = ready;
  const gh = await ghOf(ready);
  await openPr(repo, gh, 0, "the first time");
  await commitFile(repo.root, "docs/x.md", "# X\n");
  await git(["push", "-q", "origin", "main"], repo.root);
  const sync = await fx(["request", "sync", "REQ-010"], repo.root);
  expect(sync.code, sync.stdout + sync.stderr).toBe(0);
  const synced = await localBranch(repo);
  await checked(repo, synced, "pass");
  await accepted(repo);
  return { gh, synced };
}

describe("fx request pr when the pull request was recorded at an older head", () => {
  it("REQ-074/S-8/AC-7 the push brings it to the new head, recorded with the same URL", async () => {
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const { gh, synced } = await syncedAfterPr(ready);
      expect(synced).not.toBe(head);

      expect(await openPr(repo, gh, 0, "after the sync")).toContain(URL);

      await expectPushed(repo, bare, synced);
      expect(await gh.creates()).toHaveLength(1);
      expect(await openedRecords(repo)).toEqual([{ head, url: URL }, { head: synced, url: URL }]);
    });
  });

  it("REQ-074/S-8/AC-7 a commit of origin that we lack is never overwritten: PR_FAILED, and origin stays", async () => {
    await withReady(async (ready) => {
      const { repo, bare, head } = ready;
      const { gh, synced } = await syncedAfterPr(ready);
      await advanceMain(repo, bare, "REVIEW.md", "a commit of somebody else\n", INTEGRATION);
      const there = await originBranch(bare);

      expect(await openPr(repo, gh, 1, "origin is ahead")).toContain("PR_FAILED");

      expect(await originBranch(bare)).toBe(there);
      expect(await localBranch(repo)).toBe(synced);
      expect(await gh.creates()).toHaveLength(1);
      expect(await openedRecords(repo)).toEqual([{ head, url: URL }]);
    });
  });
});
