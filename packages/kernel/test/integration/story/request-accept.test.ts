import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  withoutTestChecks,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const INTEGRATION = "fx/REQ-010/integration";
const PROFILE = join(repoRoot, ".factory", "profiles", "node-ts.yaml");
const GATES = ".factory/state/gates.jsonl";

const MATH_BAD = "export function double(n: number): number { return n * 3; }\nexport function half(n: number): number { return n / 2; }\n";

const SQUARE_TEST_FILE = "packages/kernel/test/unit/square.test.ts";
const SQUARE_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });',
  "",
].join("\n");
const SQUARE_FILE = "packages/kernel/src/square.ts";
const SQUARE_GOOD = "export function square(n: number): number { return n * n; }\n";
const UNOWNED_TEST_FILE = "packages/kernel/test/unit/helper.test.ts";
const UNOWNED_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("square helper agrees", () => { expect(square(3)).toBe(10); });',
  "",
].join("\n");

const PASSING = { [MATH_FILE]: MATH_GOOD, [RED_TEST_FILE]: RED_TEST, [SQUARE_FILE]: SQUARE_GOOD, [SQUARE_TEST_FILE]: SQUARE_TEST };
const MATH_BROKEN = { ...PASSING, [MATH_FILE]: MATH_BAD };
const BOTH = ["REQ-010/S-1", "REQ-010/S-2"];

/** The factory's profile without its test and request checks, as in `request-check.test.ts`. */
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

/** Commits `files` on a new integration branch of REQ-010, records both stories landed and returns the tip. */
async function integrate(repo: StoryRepo, files: Readonly<Record<string, string>>): Promise<string> {
  const build = join(repo.root, "..", "build");
  await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(build, path)), { recursive: true });
    await writeFile(join(build, path), text);
  }
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "land(REQ-010)"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  for (const target of BOTH) await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "landed" });
  return git(["rev-parse", INTEGRATION], repo.root);
}

function lines(text: string): string[] {
  return text.split("\n");
}

/** The fake developer of a project, in a folder beside it. */
function developer(repo: StoryRepo, runs: readonly FakeRun[]): ReturnType<typeof fakeClaude> {
  return fakeClaude(join(repo.root, "..", "fake-dev"), runs);
}

/** The records of `file` written since it held `count` of them. */
async function newRecords(root: string, file: string, count: number): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, file)).slice(count);
}

/** The request checks and fix rounds among `records`, in order. */
function acceptanceSteps(records: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return records.filter((record) => record["step"] === "request_checked" || record["step"] === "acceptance_fix");
}

function ofStep(records: readonly Record<string, unknown>[], step: string): Record<string, unknown>[] {
  return records.filter((record) => record["step"] === step);
}

describe("REQ-027/S-6 fx request accept", () => {
  it("REQ-027/S-6/AC-2 a request that passes is accepted with one check and no agent", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING);
      const fake = await developer(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const steps = (await jsonLines(repo.root, STEPS)).length;
      const gates = (await jsonLines(repo.root, GATES)).length;
      const result = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("request accept REQ-010: accepted");
      const added = await newRecords(repo.root, STEPS, steps);
      expect(ofStep(added, "request_checked")).toHaveLength(1);
      expect(ofStep(added, "request_checked")[0]).toMatchObject({ target: "REQ-010", result: "pass" });
      expect(ofStep(added, "acceptance_fix")).toEqual([]);
      const gated = (await newRecords(repo.root, GATES, gates)).filter((gate) => gate["stage"] === "acceptance");
      expect(gated).toHaveLength(1);
      expect(gated[0]).toMatchObject({ target: "REQ-010", result: "pass" });
      expect(await fake.prompts()).toEqual([]);
    }, files);
  });

  it("REQ-027/S-6/AC-2 with --json the run prints one JSON document of an accepted request", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, PASSING);
      const fake = await developer(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["request", "accept", "REQ-010", "--json"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const report = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(report["request"]).toBe("REQ-010");
      expect(report["result"]).toBe("accepted");
      expect(report["checks"]).toBe(1);
      expect(report["rounds"]).toEqual([]);
      expect(report["problems"]).toEqual([]);
    }, files);
  });

  it("REQ-027/S-6/AC-3 a failing story is fixed by its round and the request accepted by the second check", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, MATH_BROKEN);
      const fake = await developer(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const steps = (await jsonLines(repo.root, STEPS)).length;
      const result = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lines(result.stdout)).toContain("REQ-010/S-1: fixed");
      expect(lines(result.stdout)).toContain("request accept REQ-010: accepted after 1 fix round");
      const added = acceptanceSteps(await newRecords(repo.root, STEPS, steps));
      expect(added).toHaveLength(3);
      expect(added[0]).toMatchObject({ step: "request_checked", target: "REQ-010", result: "fail" });
      expect(Object.keys((added[0]?.["attributed"] ?? {}) as Record<string, unknown>)).toEqual(["REQ-010/S-1"]);
      expect(added[1]).toMatchObject({ step: "acceptance_fix", target: "REQ-010/S-1", result: "pass" });
      expect(added[2]).toMatchObject({ step: "request_checked", target: "REQ-010", result: "pass" });
      const gates = (await jsonLines(repo.root, GATES)).slice(-2);
      expect(gates[0]).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "fail" });
      expect(gates[1]).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "pass" });
    }, files);
  });

  it("REQ-027/S-6/AC-3 with --json the report counts two checks and the story's round", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, MATH_BROKEN);
      const fake = await developer(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["request", "accept", "REQ-010", "--json"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const report = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(report["request"]).toBe("REQ-010");
      expect(report["result"]).toBe("accepted");
      expect(report["checks"]).toBe(2);
      expect(report["rounds"]).toEqual([{ target: "REQ-010/S-1", result: "pass" }]);
    }, files);
  });

  it("REQ-027/S-6/AC-4 a failure no story owns stops after one check with FIX_NOT_ATTRIBUTED", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, { ...PASSING, [UNOWNED_TEST_FILE]: UNOWNED_TEST });
      const fake = await developer(repo, [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const steps = (await jsonLines(repo.root, STEPS)).length;
      const result = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("FIX_NOT_ATTRIBUTED");
      expect(lines(result.stdout)).toContain("request accept REQ-010: not accepted");
      const added = await newRecords(repo.root, STEPS, steps);
      const checked = ofStep(added, "request_checked");
      expect(checked).toHaveLength(1);
      expect(checked[0]).toMatchObject({ target: "REQ-010", result: "fail" });
      expect(checked[0]?.["unattributed"]).toEqual(["square helper agrees"]);
      expect(ofStep(added, "acceptance_fix")).toEqual([]);
      expect(await fake.prompts()).toEqual([]);
    }, files);
  });

  it("REQ-027/S-6/AC-5 a round that does not fix stops after the second check", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, MATH_BROKEN);
      const fake = await developer(repo, [{}]);
      const steps = (await jsonLines(repo.root, STEPS)).length;
      const result = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(lines(result.stdout).some((line) => line.startsWith("REQ-010/S-1: not fixed")), result.stdout).toBe(true);
      expect(lines(result.stdout)).toContain("request accept REQ-010: not accepted");
      const added = await newRecords(repo.root, STEPS, steps);
      const checked = ofStep(added, "request_checked");
      expect(checked).toHaveLength(2);
      for (const record of checked) expect(record).toMatchObject({ target: "REQ-010", result: "fail" });
      const fixes = ofStep(added, "acceptance_fix");
      expect(fixes).toHaveLength(1);
      expect(fixes[0]).toMatchObject({ target: "REQ-010/S-1", result: "fail" });
    }, files);
  });

  it("REQ-027/S-6/AC-5 with --json the report of a round that does not fix says why it stopped", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, MATH_BROKEN);
      const fake = await developer(repo, [{}]);
      const result = await fx(["request", "accept", "REQ-010", "--json"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const report = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(report["result"]).toBe("not accepted");
      expect(report["checks"]).toBe(2);
      expect(report["rounds"]).toEqual([{ target: "REQ-010/S-1", result: "fail" }]);
      expect(report["problems"], "the stop reason is missing from the JSON report").not.toEqual([]);
      expect(JSON.stringify(report["problems"])).toContain("still failing after the fix round");
    }, files);
  });

  it("REQ-027/S-6/AC-6 a story whose round was used gets none on the next run", async () => {
    const files = { ".factory/profiles/node-ts.yaml": await fixtureProfile() };
    await withStoryRepo(async (repo) => {
      await integrate(repo, MATH_BROKEN);
      const fake = await developer(repo, [{}]);
      const first = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(first.code, first.stdout + first.stderr).toBe(1);
      const calls = (await fake.prompts()).length;
      const steps = (await jsonLines(repo.root, STEPS)).length;
      const second = await fx(["request", "accept", "REQ-010"], repo.root, fake.env);
      expect(second.code, second.stdout + second.stderr).toBe(1);
      expect(second.stdout + second.stderr).toContain("FIX_ROUND_USED");
      expect(lines(second.stdout)).toContain("request accept REQ-010: not accepted");
      expect(await fake.prompts()).toHaveLength(calls);
      const added = await newRecords(repo.root, STEPS, steps);
      expect(ofStep(added, "request_checked")).toHaveLength(1);
      expect(ofStep(added, "acceptance_fix")).toEqual([]);
    }, files);
  });
});
