import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { failingGit } from "../../support/failing-git.ts";
import { GITHUB_SECRET, PLAIN_VALUE } from "../../support/fake-secrets.ts";
import { run } from "../../support/temp-workspace.ts";
import { changedPaths, commitOnto, setBranch, stateFiles, tipOf, type TreeEdit } from "../../support/state-branch.ts";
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

interface FakeGh {
  readonly env: Readonly<Record<string, string>>;
  /** The arguments of each call so far, in order. */
  calls(): Promise<string[][]>;
  /** The body file of the last call. */
  body(): Promise<string>;
}

/** Writes a fake `gh` that logs its arguments, copies its body file to `body.md` and prints `output`, then exits with `exit`. */
async function fakeGh(dir: string, output: string, exit = 0): Promise<FakeGh> {
  await mkdir(dir, { recursive: true });
  const log = join(dir, "gh-calls.jsonl");
  const body = join(dir, "body.md");
  const bin = join(dir, "gh");
  const logger = [
    'const fs = require("node:fs");',
    "const args = process.argv.slice(3);",
    'fs.appendFileSync(process.argv[1], JSON.stringify(args) + "\\n");',
    'const at = args.indexOf("--body-file");',
    "if (at >= 0) fs.copyFileSync(args[at + 1], process.argv[2]);",
  ].join(" ");
  const script = [
    "#!/bin/sh",
    `"${process.execPath}" -e '${logger}' "${log}" "${body}" "$@"`,
    `printf '%s\\n' '${output}'`,
    `exit ${String(exit)}`,
    "",
  ].join("\n");
  await writeFile(bin, script, { mode: 0o755 });
  return {
    env: { FX_GH_BIN: bin },
    calls: async () => {
      const text = await readFile(log, "utf8").catch(() => "");
      return text
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as string[]);
    },
    body: () => readFile(body, "utf8"),
  };
}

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
      expect(await originBranch(bare)).toBe(head);
      const calls = await gh.calls();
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
      const calls = await gh.calls();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.slice(0, 2)).toEqual(["pr", "create"]);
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
      expect(await originBranch(bare)).toBe(t);
      const opened = prOpened(await jsonLines(repo.root, STEPS));
      expect(opened).toHaveLength(1);
      expect(opened[0]).toMatchObject({ target: "REQ-010", head: t, url: URL });
      const { tip, parent, subject } = await tipOf(repo.root, INTEGRATION);
      expect(parent).toBe(t);
      expect(subject).toBe(`state(REQ-010): pr opened at ${t.slice(0, 7)}`);
      expect(await changedPaths(repo.root, tip)).toEqual([`M\t${STEPS}`]);
      expect(lines(first.stdout)).toContain(`state committed: ${tip.slice(0, 7)} (not pushed)`);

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
      expect(await originBranch(bare)).toBe(t);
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

/** Gives origin's `main` one more commit writing `text` at `path`, from another clone. */
async function advanceMain(repo: StoryRepo, bare: string, path: string, text: string): Promise<void> {
  const other = join(repo.root, "..", "other");
  await git(["clone", "-q", bare, other], repo.root);
  await mkdir(dirname(join(other, path)), { recursive: true });
  await writeFile(join(other, path), text);
  await git(["add", "-A"], other);
  await git(["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "a commit on main"], other);
  await git(["push", "-q", "origin", "HEAD:refs/heads/main"], other);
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
      expect(await originBranch(bare)).toBe(head);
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
      expect(await originBranch(bare)).toBe(head);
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
