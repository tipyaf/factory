import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkRequest } from "../../../src/loop/request-check.ts";
import { exists } from "../../../src/loop/util.ts";
import { readProfileChecks } from "../../../src/story/green.ts";
import { databaseUrl, GITHUB_SECRET } from "../../support/fake-secrets.ts";
import { changedPaths, commitOnto, setBranch, tipOf } from "../../support/state-branch.ts";
import { appendLine, fx, git, jsonLines, LOCK_RUNNER_FOLDER, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, STEPS, unlockRunnerFolder, withoutTestChecks, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const INTEGRATION = "fx/REQ-010/integration";
const PROFILE = join(repoRoot, ".factory", "profiles", "node-ts.yaml");

const SQUARE_TEST_FILE = "packages/kernel/test/unit/square.test.ts";
const SQUARE_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });',
  "",
].join("\n");
const SQUARE_FILE = "packages/kernel/src/square.ts";
const SQUARE_GOOD = "export function square(n: number): number { return n * n; }\n";

/**
 * The factory's profile without its test and request checks: they need the factory's `scripts/`
 * folder and its `mutation` script, which the fixture project does not have.
 */
async function fixtureProfile(): Promise<string> {
  const kept: string[] = [];
  let dropping = false;
  for (const line of withoutTestChecks(await readFile(PROFILE, "utf8")).split("\n")) {
    if (line.startsWith("request_checks:")) dropping = true;
    else if (dropping && !/^\s/.test(line)) dropping = false;
    if (!dropping) kept.push(line);
  }
  return kept.join("\n");
}

/** Commits `files` on a new integration branch of REQ-010 and records `landed` for `landed` stories. */
async function integrate(repo: StoryRepo, files: Readonly<Record<string, string>>, landed: readonly string[]): Promise<string> {
  const build = join(repo.root, "..", "build");
  await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(build, path)), { recursive: true });
    await writeFile(join(build, path), text);
  }
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "land(REQ-010)"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  for (const target of landed) await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "landed" });
  return git(["rev-parse", INTEGRATION], repo.root);
}

const PASSING = { [MATH_FILE]: MATH_GOOD, [RED_TEST_FILE]: RED_TEST, [SQUARE_FILE]: SQUARE_GOOD, [SQUARE_TEST_FILE]: SQUARE_TEST };
const BOTH = ["REQ-010/S-1", "REQ-010/S-2"];

function lines(text: string): string[] {
  return text.split("\n");
}

describe("REQ-022/S-2 fx request check", () => {
  it("REQ-022/S-2/AC-2 a request whose checks pass is recorded as passed and its worktree removed", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const head = await integrate(repo, PASSING, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("unit tests: pass");
      expect(lines(result.stdout)).toContain("coverage: pass");
      expect(lines(result.stdout)).toContain("request check REQ-010: passed");
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "request_checked", target: "REQ-010", result: "pass", head });
      // A preflight relies on this record only when it says it ran on macOS (scripts/request-reuse.ts).
      expect(last).toHaveProperty("platform", process.platform);
      expect(await exists(join(repo.worktrees, "REQ-010"))).toBe(false);
    }, files);
  });

  it("REQ-022/S-2/AC-2 a worktree left by an interrupted check does not block the next check", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const head = await integrate(repo, PASSING, BOTH);
      await git(["worktree", "add", "-q", "--detach", join(repo.worktrees, "REQ-010"), INTEGRATION], repo.root);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("request check REQ-010: passed");
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "request_checked", target: "REQ-010", result: "pass", head });
      expect(await exists(join(repo.worktrees, "REQ-010"))).toBe(false);
    }, files);
  });

  it("REQ-064/S-1/AC-4 a folder of the test runner that cannot be removed does not hide the result of the check", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const head = await integrate(repo, { ...PASSING, [SQUARE_TEST_FILE]: LOCK_RUNNER_FOLDER + SQUARE_TEST }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      await unlockRunnerFolder(join(repo.worktrees, "REQ-010"));
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("request check REQ-010: passed");
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "request_checked", result: "pass", head });
    }, files);
  });

  it("REQ-022/S-2/AC-3 a failing test fails the request check", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, [SQUARE_TEST_FILE]: SQUARE_TEST.replace("toBe(9)", "toBe(10)") }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("unit tests: fail");
      expect(lines(result.stdout)).toContain("request check REQ-010: failed");
      const checked = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "request_checked");
      expect(checked.at(-1)).toMatchObject({ target: "REQ-010", result: "fail" });
    }, files);
  });

  it("REQ-022/S-2/AC-3 a secret in a file with a name outside ASCII fails rule SEC-001", async () => {
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, "packages/kernel/src/clé.txt": `${databaseUrl("app", "hunter22")}\n` }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("rule SEC-001: fail");
    }, { ".factory/profiles/node-ts.yaml": await fixtureProfile() });
  });

  it("REQ-022/S-2/AC-3 a request with a story not landed is refused and nothing is recorded", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, ["REQ-010/S-1"]);
      const before = await jsonLines(repo.root, STEPS);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const problem = lines(result.stdout + result.stderr).find((line) => line.includes("REQUEST_NOT_LANDED"));
      expect(problem).toContain("REQ-010/S-2");
      expect(await jsonLines(repo.root, STEPS)).toEqual(before);
    }, files);
  });
});

describe("REQ-022/S-3 fx request check attributes its failing tests", () => {
  it("REQ-022/S-3/AC-2 a failing test is attributed to the story its AC ID names", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, [SQUARE_TEST_FILE]: SQUARE_TEST.replace("toBe(9)", "toBe(10)") }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("REQ-010/S-2: 1 failing tests");
      expect(lines(result.stdout).some((line) => line.startsWith("REQ-010/S-1:"))).toBe(false);
      expect(lines(result.stdout).some((line) => line.startsWith("unattributed:"))).toBe(false);
      const last = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "request_checked").at(-1);
      expect(last?.["attributed"]).toEqual({ "REQ-010/S-2": ["REQ-010/S-2/AC-1 squares"] });
      expect(last?.["unattributed"]).toEqual([]);
    }, files);
  });

  it("REQ-022/S-3/AC-2 a failing test naming no AC of the request is counted unattributed, not given to a story", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    const broken = SQUARE_TEST.replace('"REQ-010/S-2/AC-1 squares"', '"square helper agrees"').replace("toBe(9)", "toBe(10)");
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, [SQUARE_TEST_FILE]: broken }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("unattributed: 1 failing tests");
      expect(lines(result.stdout).some((line) => line.startsWith("REQ-010/S-"))).toBe(false);
      const last = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "request_checked").at(-1);
      expect(last?.["attributed"]).toEqual({});
      expect(last?.["unattributed"]).toEqual(["square helper agrees"]);
    }, files);
  });

  it("REQ-022/S-3/AC-2 a story test whose setup hook throws is attributed to its story", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    const broken = SQUARE_TEST.replace(
      'import { expect, it } from "vitest";',
      'import { beforeAll, expect, it } from "vitest";\nbeforeAll(() => { throw new Error("setup broke"); });',
    );
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, [SQUARE_TEST_FILE]: broken }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("unit tests: fail");
      expect(lines(result.stdout)).toContain("REQ-010/S-2: 1 failing tests");
      const last = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "request_checked").at(-1);
      expect(last?.["attributed"]).toEqual({ "REQ-010/S-2": ["REQ-010/S-2/AC-1 squares"] });
      expect(last?.["unattributed"]).toEqual([]);
    }, files);
  });
});

describe("REQ-026/S-4 the factory's request checks", () => {
  // REQ-062 adds `fx check sast` and REQ-067 the unused code; the mutation dry run that REQ-026 took out stays out.
  it("REQ-026/S-4/AC-3 the factory's profile has two request checks, the unused code and check sast, and no mutation dry run", async () => {
    const checks = readProfileChecks(parse(await readFile(PROFILE, "utf8")));
    expect(checks.requestChecks).toEqual([
      { id: "UNUSED", check: "pnpm unused" },
      { id: "SAST", check: "node packages/kernel/src/cli/main.ts check sast --tracked {tracked}" },
    ]);
  });
});

/** The fixture profile with an `install` command and, when given, request checks. */
async function installProfile(install: string, requestChecks: readonly string[] = []): Promise<string> {
  const checks = requestChecks.length === 0 ? "" : ["request_checks:", ...requestChecks.map((check) => `  - ${check}`), ""].join("\n");
  return `${(await fixtureProfile()).trimEnd()}\ninstall: { command: ${JSON.stringify(install)} }\n${checks}`;
}

function checkedRecords(records: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return records.filter((record) => record["step"] === "request_checked");
}

describe("REQ-023/S-1 fx request check installs the dependencies", () => {
  it("REQ-023/S-1/AC-2 the request check runs on installed, not linked, dependencies", async () => {
    const profile = await installProfile("mkdir node_modules && touch node_modules/.installed", [
      '{ id: deps, check: "test ! -L node_modules && test -f node_modules/.installed" }',
    ]);
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      const checkLines = lines(result.stdout).filter((line) => /^\S.*: (pass|fail)$/.test(line));
      expect(checkLines[0], result.stdout + result.stderr).toBe("install: pass");
      expect(lines(result.stdout)).toContain("request check deps: pass");
      const last = checkedRecords(await jsonLines(repo.root, STEPS)).at(-1);
      const checks = last?.["checks"] as unknown[] | undefined;
      expect(checks?.[0]).toEqual({ name: "install", ok: true });
      expect(await exists(join(repo.worktrees, "REQ-010"))).toBe(false);
    }, { ".factory/profiles/node-ts.yaml": profile });
  });

  it("REQ-023/S-1/AC-3 a failed install stops the request check", async () => {
    const profile = await installProfile("echo store missing >&2; exit 3");
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("install: fail");
      expect(result.stdout + result.stderr).toContain("store missing");
      expect(lines(result.stdout).some((line) => line.startsWith("unit tests"))).toBe(false);
      const last = checkedRecords(await jsonLines(repo.root, STEPS)).at(-1);
      expect(last?.["result"]).toBe("fail");
      expect(last?.["checks"]).toEqual([{ name: "install", ok: false }]);
    }, { ".factory/profiles/node-ts.yaml": profile });
  });
});

const GATES = ".factory/state/gates.jsonl";
const ACCEPTANCE = ".factory/requests/REQ-010/checklists/acceptance.yaml";
const ITEMS = ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"];

interface AcceptanceItem {
  readonly id: string;
  readonly state: string;
  readonly reason?: string;
}

async function acceptanceItems(root: string): Promise<AcceptanceItem[]> {
  return (parse(await readFile(join(root, ACCEPTANCE), "utf8")) as { items: AcceptanceItem[] }).items;
}

async function gatesText(root: string): Promise<string> {
  return readFile(join(root, GATES), "utf8").catch(() => "");
}

/** Gives the main checkout an `origin` whose `main` gained one commit, as `originAhead` of `sync.test.ts`; returns it. */
async function originAhead(repo: StoryRepo): Promise<string> {
  const bare = join(repo.root, "..", "origin.git");
  const other = join(repo.root, "..", "other");
  await git(["clone", "-q", "--bare", repo.root, bare], repo.root);
  await git(["remote", "add", "origin", bare], repo.root);
  await git(["fetch", "-q", "origin"], repo.root);
  await git(["clone", "-q", bare, other], repo.root);
  await git(["config", "user.name", "Ada"], other);
  await git(["config", "user.email", "ada@example.com"], other);
  const committed = await readFile(join(other, STEPS), "utf8").catch(() => "");
  const local = await readFile(join(repo.root, STEPS), "utf8");
  const added = local.slice(committed.length).split("\n").slice(0, 2).map((line) => line + "\n").join("");
  await mkdir(dirname(join(other, STEPS)), { recursive: true });
  await writeFile(join(other, STEPS), committed + added);
  await mkdir(join(other, "docs"), { recursive: true });
  await writeFile(join(other, "docs/x.md"), "# X\n");
  await git(["add", "-A"], other);
  await git(["commit", "-q", "-m", "state(REQ-010/S-1): records"], other);
  await git(["push", "-q", "origin", "main"], other);
  return git(["rev-parse", "HEAD"], other);
}

describe("REQ-027/S-3 fx request check records the acceptance gate", () => {
  it("REQ-027/S-3/AC-3 a passing request check records a passing acceptance gate, run after run", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, BOTH);
      const first = await fx(["request", "check", "REQ-010"], repo.root);
      expect(first.code, first.stdout + first.stderr).toBe(0);
      expect(lines(first.stdout)).toContain("acceptance gate: pass");
      const second = await fx(["request", "check", "REQ-010", "--json"], repo.root);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      const report = JSON.parse(second.stdout) as Record<string, unknown>;
      expect(report["acceptance"]).toBe("pass");
      const items = await acceptanceItems(repo.root);
      expect(items.map((item) => [item.id, item.state])).toEqual(ITEMS.map((id) => [id, "covered"]));
      const gates = (await jsonLines(repo.root, GATES)).slice(-2);
      expect(gates).toHaveLength(2);
      for (const gate of gates) expect(gate).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "pass" });
      const steps = (await jsonLines(repo.root, STEPS)).slice(-2);
      for (const step of steps) expect(step).toMatchObject({ step: "request_checked", target: "REQ-010", result: "pass" });
    }, files);
  });

  it("REQ-027/S-3/AC-4 a failing unit test records a failing acceptance gate naming it", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, [RED_TEST_FILE]: RED_TEST.replace("toBe(4)", "toBe(5)") }, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("acceptance gate: fail");
      const gate = (await jsonLines(repo.root, GATES)).at(-1);
      expect(gate).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "fail" });
      const problems = (gate?.["problems"] ?? []) as { code: string; message: string }[];
      const notCovered = problems.filter((item) => item.code === "ITEM_NOT_COVERED").map((item) => item.message);
      expect(notCovered.some((message) => message.includes("tests-green") && message.includes("unit tests fails")), JSON.stringify(problems)).toBe(true);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "request_checked", target: "REQ-010", result: "fail" });
      expect(last?.["attributed"]).toEqual({ "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] });
    }, files);
  });

  it("REQ-027/S-3/AC-5 a failed install is recorded too, a request not landed records nothing", async () => {
    const profile = await installProfile("echo store missing >&2; exit 3");
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout)).toContain("acceptance gate: fail");
      expect(await acceptanceItems(repo.root)).toEqual([
        { id: "stories-landed", state: "covered", anchor: ".factory/requests/REQ-010/request.md#stories" },
        { id: "tests-green", state: "missing", reason: "install fails" },
        { id: "profile-checks-pass", state: "missing", reason: "not run: install fails" },
        { id: "coverage-complete", state: "missing", reason: "not run: install fails" },
      ]);
      const gate = (await jsonLines(repo.root, GATES)).at(-1);
      expect(gate).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "fail" });
    }, { ".factory/profiles/node-ts.yaml": profile });
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, ["REQ-010/S-1"]);
      const before = await gatesText(repo.root);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REQUEST_NOT_LANDED");
      expect(await exists(join(repo.root, ACCEPTANCE))).toBe(false);
      expect(await gatesText(repo.root)).toBe(before);
    }, { ".factory/profiles/node-ts.yaml": await fixtureProfile() });
  });

  it("REQ-027/S-3/AC-7 fx state sync keeps the acceptance checklist and the local records", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING, BOTH);
      const checked = await fx(["request", "check", "REQ-010"], repo.root);
      expect(checked.code, checked.stdout + checked.stderr).toBe(0);
      const checklist = await readFile(join(repo.root, ACCEPTANCE), "utf8");
      const gates = await jsonLines(repo.root, GATES);
      const steps = await jsonLines(repo.root, STEPS);
      const target = await originAhead(repo);
      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout + result.stderr).not.toContain("SYNC_DIRTY");
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      expect(await readFile(join(repo.root, ACCEPTANCE), "utf8")).toBe(checklist);
      const gatesAfter = await jsonLines(repo.root, GATES);
      for (const record of gates) expect(gatesAfter).toContainEqual(record);
      const stepsAfter = await jsonLines(repo.root, STEPS);
      for (const record of steps) expect(stepsAfter).toContainEqual(record);
    }, files);
  });
});

/** The lines of `steps.jsonl` in the commit `commit`. */
async function committedSteps(root: string, commit: string): Promise<string[]> {
  return (await git(["show", `${commit}:${STEPS}`], root)).split("\n");
}

async function localSteps(root: string): Promise<string[]> {
  return (await readFile(join(root, STEPS), "utf8")).split("\n").filter((line) => line !== "");
}

describe("REQ-034/S-1 fx request check commits its record on the integration branch", () => {
  it("REQ-034/S-1/AC-4 a passing check commits its records on the tested tip", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const t = await integrate(repo, PASSING, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const { tip, parent, subject } = await tipOf(repo.root, INTEGRATION);
      expect(parent).toBe(t);
      expect(subject).toBe(`state(REQ-010): request check pass at ${t.slice(0, 7)}`);
      const changed = await changedPaths(repo.root, tip);
      expect(changed.length).toBeGreaterThan(0);
      for (const line of changed) expect(line).toMatch(/^[AM]\t\.factory\/state\/[^/]+\.jsonl$/);
      const last = JSON.parse((await committedSteps(repo.root, tip)).at(-1) ?? "{}") as Record<string, unknown>;
      expect(last).toMatchObject({ step: "request_checked", target: "REQ-010", head: t, result: "pass" });
      expect(lines(result.stdout)).toContain(`state committed: ${tip.slice(0, 7)}`);

      // The branch is checked out: the records are not committed, and the check keeps its own result.
      const second = join(repo.root, "..", "second");
      await git(["worktree", "add", "-q", second, INTEGRATION], repo.root);
      const refused = await fx(["request", "check", "REQ-010"], repo.root);
      expect(refused.stdout).toMatch(/^STATE_COMMIT_CHECKED_OUT .*\/second; commit the records there$/m);
      expect(refused.code, refused.stdout + refused.stderr).toBe(0);
      expect((await tipOf(repo.root, INTEGRATION)).tip).toBe(tip);

      // Records that could not be committed there either are still a refusal: a secret, then records that diverged.
      await appendFile(join(repo.root, STEPS), `${JSON.stringify({ note: GITHUB_SECRET })}\n`);
      const leaking = await fx(["request", "check", "REQ-010"], repo.root);
      expect(leaking.stdout).toContain("SECRET_FOUND");
      expect(leaking.stdout).toContain("STATE_COMMIT_CHECKED_OUT");
      expect(leaking.stdout + leaking.stderr).not.toContain(GITHUB_SECRET);
      expect(leaking.code).toBe(1);

      await appendFile(join(second, STEPS), "{bad\n");
      await git(["commit", "-q", "-a", "-m", "hand edit"], second);
      const broken = await fx(["request", "check", "REQ-010"], repo.root);
      expect(broken.stdout).toContain("STATE_COMMIT_DIVERGED");
      expect(broken.stdout).toContain("STATE_COMMIT_CHECKED_OUT");
      expect(broken.code).toBe(1);
    }, files);
  });

  it("REQ-034/S-1/AC-4 a failed install commits its failing record too and still exits 1", async () => {
    const profile = await installProfile("exit 1");
    await withStoryRepo(async (repo) => {
      const t = await integrate(repo, PASSING, BOTH);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const { tip, parent, subject } = await tipOf(repo.root, INTEGRATION);
      expect(parent).toBe(t);
      expect(subject.endsWith(`request check fail at ${t.slice(0, 7)}`), subject).toBe(true);
      const last = JSON.parse((await committedSteps(repo.root, tip)).at(-1) ?? "{}") as Record<string, unknown>;
      expect(last).toMatchObject({ step: "request_checked", target: "REQ-010", head: t, result: "fail" });
    }, { ".factory/profiles/node-ts.yaml": profile });
  });

  it("REQ-034/S-1/AC-6 a line that is not JSON on the branch refuses the commit and keeps the record", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const t0 = await integrate(repo, PASSING, BOTH);
      const [l1, l2] = await localSteps(repo.root);
      const t = await commitOnto(repo.root, t0, { [STEPS]: `${String(l1)}\n${String(l2)}\n{bad\n` }, "hand edit");
      await setBranch(repo.root, INTEGRATION, t);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const problem = (result.stdout + result.stderr).split("\n").find((line) => line.includes("STATE_COMMIT_DIVERGED"));
      expect(problem, result.stdout + result.stderr).toContain(STEPS);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(t);
      const local = await localSteps(repo.root);
      expect(local).toHaveLength(3);
      expect(local.slice(0, 2)).toEqual([l1, l2]);
      expect(JSON.parse(local[2] ?? "{}")).toMatchObject({ step: "request_checked", target: "REQ-010", head: t });
    }, files);
  });

  it("REQ-034/S-1/AC-6 lines in another order in the main checkout are appended after the branch's lines", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      const t0 = await integrate(repo, PASSING, BOTH);
      const [l1, l2] = await localSteps(repo.root);
      const t = await commitOnto(repo.root, t0, { [STEPS]: `${String(l1)}\n${String(l2)}\n` }, "state(REQ-010): records");
      await setBranch(repo.root, INTEGRATION, t);
      await writeFile(join(repo.root, STEPS), `${String(l2)}\n${String(l1)}\n`);
      const result = await fx(["request", "check", "REQ-010"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const { tip, parent } = await tipOf(repo.root, INTEGRATION);
      expect(parent).toBe(t);
      const r = (await localSteps(repo.root)).at(-1);
      expect(JSON.parse(r ?? "{}")).toMatchObject({ step: "request_checked", target: "REQ-010", head: t });
      expect(await committedSteps(repo.root, tip)).toEqual([l1, l2, r]);
    }, files);
  });
});

/** A profile that runs only these request checks. */
function trackedProfile(checks: Readonly<Record<string, string>>): string {
  return [
    "format: 1",
    "runners:",
    '  unit: { command: "pnpm vitest run {files}" }',
    '  integration: { command: "pnpm vitest run {files}" }',
    "rules: []",
    "request_checks:",
    ...Object.entries(checks).map(([id, check]) => `  - { id: ${id}, check: ${JSON.stringify(check)} }`),
    "",
  ].join("\n");
}

/** The result of each request check of REQ-010, by the id of the check. */
async function requestChecks(repo: StoryRepo): Promise<Map<string, { readonly ok: boolean; readonly output: string }>> {
  const outcome = await checkRequest(repo.root, "REQ-010", () => "2026-12-23T10:00:00.000Z");
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
  return new Map(outcome.run.checks.map((check) => [check.name.replace(/^request check /, ""), check]));
}

describe("REQ-062/S-1 fx request check gives a request check the list of tracked files", () => {
  it("REQ-062/S-1/AC-5 each check gets git's own list, and none once a check changed a tracked file", async () => {
    const changed = "docs/changed.md";
    const profile = trackedProfile({
      spoil: "chmod u+w {tracked}; echo x >> {tracked}; true",
      first: "cat {tracked}",
      change: `echo x >> ${changed}`,
      second: "cat {tracked}",
    });
    await withStoryRepo(async (repo) => {
      await integrate(repo, { [MATH_FILE]: MATH_GOOD, [changed]: "# Changed\n", "docs/two words é.md": "# Two\n" }, BOTH);
      const copy = join(repo.root, "..", "copy");
      await git(["worktree", "add", "-q", "--detach", copy, INTEGRATION], repo.root);
      const listed = (await run("git", ["ls-files", "--deduplicate", "-z"], copy)).stdout;
      await git(["worktree", "remove", "--force", copy], repo.root);
      expect(listed.split("\0")).toContain("docs/two words é.md");

      const checks = await requestChecks(repo);
      expect(checks.get("first")?.output).toBe(listed);
      expect(checks.get("first")?.ok).toBe(true);
      expect(checks.get("change")?.ok, checks.get("change")?.output).toBe(true);
      const second = checks.get("second");
      expect(second?.ok).toBe(false);
      expect(second?.output).toMatch(/chang|modif/i);
      expect(second?.output).not.toContain("\0");
      expect(second?.output).not.toContain(MATH_FILE);
    }, { ".factory/profiles/node-ts.yaml": profile });
  });

  it("REQ-062/S-1/AC-5 each list lies alone in a folder of its own, removed after the command", async () => {
    const show = "echo {tracked}; ls -A \"$(dirname {tracked})\"";
    await withStoryRepo(async (repo) => {
      await integrate(repo, { [MATH_FILE]: MATH_GOOD }, BOTH);
      const checks = await requestChecks(repo);
      const shown = ["one", "two"].map((id) => lines((checks.get(id)?.output ?? "").trimEnd()));
      const folders: string[] = [];
      for (const [path = "", ...names] of shown) {
        expect(isAbsolute(path), path).toBe(true);
        expect(names).toEqual([basename(path)]);
        expect(await exists(dirname(path)), path).toBe(false);
        folders.push(dirname(path));
      }
      expect(new Set(folders).size).toBe(2);
    }, { ".factory/profiles/node-ts.yaml": trackedProfile({ one: show, two: show }) });
  });

  it("REQ-062/S-1/AC-5 no list once a check changed a tracked file and hid it from git behind new attributes", async () => {
    const hide = [
      `printf '${MATH_FILE} working-tree-encoding=UTF-16LE\\n' > .gitattributes`,
      `iconv -f UTF-8 -t UTF-16LE ${MATH_FILE} > .copy`,
      `cat .copy > ${MATH_FILE}`,
      "rm .copy",
    ].join(" && ");
    await withStoryRepo(async (repo) => {
      await integrate(repo, { [MATH_FILE]: MATH_GOOD }, BOTH);
      const checks = await requestChecks(repo);
      expect(checks.get("hide")?.ok, checks.get("hide")?.output).toBe(true);
      expect(checks.get("listed")?.ok).toBe(false);
      expect(checks.get("listed")?.output).not.toContain("\0");
    }, { ".factory/profiles/node-ts.yaml": trackedProfile({ hide, listed: "cat {tracked}" }) });
  });

  it("REQ-062/S-1/AC-5 a nested repository left by a check fails the next list only, and the run is recorded", async () => {
    await withStoryRepo(async (repo) => {
      await integrate(repo, { [MATH_FILE]: MATH_GOOD }, BOTH);
      const checks = await requestChecks(repo);
      expect(checks.get("nest")?.ok, checks.get("nest")?.output).toBe(true);
      expect(checks.get("listed")?.ok).toBe(false);
      expect(checks.get("listed")?.output).not.toContain("\0");
      expect(checkedRecords(await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ target: "REQ-010", result: "fail" });
    }, { ".factory/profiles/node-ts.yaml": trackedProfile({ nest: "mkdir -p fixture/.git", listed: "cat {tracked}" }) });
  });
});
