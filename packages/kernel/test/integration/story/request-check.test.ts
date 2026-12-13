import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { exists } from "../../../src/loop/util.ts";
import { readProfileChecks } from "../../../src/story/green.ts";
import { appendLine, fx, git, jsonLines, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, STEPS, withoutTestChecks, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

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

describe("REQ-022/S-2 the factory's request checks", () => {
  it("REQ-022/S-2/AC-4 the factory's profile runs Stryker's dry run once per request", async () => {
    const checks = readProfileChecks(parse(await readFile(PROFILE, "utf8")));
    expect(checks.requestChecks).toEqual([{ id: "mutation-dry-run", check: "pnpm mutation --dry-run" }]);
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
