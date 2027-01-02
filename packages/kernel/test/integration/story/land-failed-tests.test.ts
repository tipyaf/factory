import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOW_FILE, GITHUB_SECRET, MALFORMED_ALLOW } from "../../support/fake-secrets.ts";
import { commitByHand } from "../../support/hand-commits.ts";
import {
  fakeClaude,
  fx,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STORY,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const HIDDEN = "[not shown: it holds a secret]";
const SUPPORT_FILE = "packages/kernel/test/support/helper.ts";
const OLDER_FILE = "packages/kernel/test/unit/older.test.ts";
const OLDER_TITLE = "the helper keeps its number";
const PASSING_TITLE = "the helper is a number";

const START = GITHUB_SECRET.slice(0, 20);
const END = GITHUB_SECRET.slice(20);
/** In the code of a test: the token, cut by the escape of a zero-width space. */
const CUT_TOKEN = `${START}\\u200b${END}`;

/** A story of `kind: tests` for code that exists, and an older test, with this title, of the support file. */
function testOnly(title: string): Record<string, string> {
  return {
    [STORY]: (PROJECT_FILES[STORY] ?? "").replace("component: kernel\n", "component: kernel\nkind: tests\n"),
    [MATH_FILE]: MATH_GOOD,
    [OLDER_FILE]: [
      'import { expect, it } from "vitest";',
      'import { helper } from "../support/helper.ts";',
      `it("${title}", () => { expect(helper).toBe(1); });`,
      `it("${PASSING_TITLE}", () => { expect(typeof helper).toBe("number"); });`,
      "",
    ].join("\n"),
  };
}

async function step(repo: StoryRepo, name: string, runs: readonly FakeRun[]): Promise<void> {
  const fake = await fakeClaude(join(repo.root, "..", `fake-${name}`), runs);
  const result = await fx(["story", name, TARGET], repo.root, fake.env);
  if (result.code !== 0) throw new Error(`${name} failed: ${result.stdout}${result.stderr}`);
}

interface Refusal {
  readonly output: string;
  /** What the record of the `build` gate says of the item `story-tests-green`. */
  readonly reason: string;
  /** The text of every file under `.factory/` of the main checkout. */
  readonly records: string;
}

async function factoryTexts(root: string): Promise<string> {
  const entries = await readdir(join(root, ".factory"), { recursive: true, withFileTypes: true });
  const texts = entries.filter((entry) => entry.isFile()).map((entry) => readFile(join(entry.parentPath, entry.name), "utf8"));
  return (await Promise.all(texts)).join("\n");
}

async function refusedLanding(repo: StoryRepo): Promise<Refusal> {
  const result = await fx(["story", "land", TARGET], repo.root);
  const output = result.stdout + result.stderr;
  expect(result.code, output).toBe(1);
  const gate = (await jsonLines(repo.root, ".factory/state/gates.jsonl")).findLast((record) => record["stage"] === "build");
  const problems = (gate?.["problems"] ?? []) as readonly { readonly message: string }[];
  const reasons = problems.map((item) => item.message).filter((message) => message.includes("story-tests-green"));
  expect(reasons, output).toHaveLength(1);
  return { output, reason: reasons[0] ?? "", records: await factoryTexts(repo.root) };
}

/** The landing of a test-only story whose red commit gives the support file this text. */
function landTestOnly(title: string, support: string, beforeLanding?: (root: string) => Promise<void>): Promise<Refusal> {
  return withStoryRepo(async (repo) => {
    await step(repo, "start", []);
    await step(repo, "red", [{ write: { [RED_TEST_FILE]: RED_TEST, [SUPPORT_FILE]: support } }]);
    await beforeLanding?.(repo.root);
    return refusedLanding(repo);
  }, testOnly(title));
}

/** The landing of a story with its green step, whose own test, with this title, fails since a later change of the source. */
function landBrokenCode(title: string): Promise<Refusal> {
  return withStoryRepo(async (repo) => {
    await step(repo, "start", []);
    await step(repo, "red", [{ write: { [RED_TEST_FILE]: RED_TEST.replace("AC-1 doubles", `AC-1 ${title}`) } }]);
    await step(repo, "green", [{ write: { [MATH_FILE]: MATH_GOOD } }]);
    await commitByHand(join(repo.worktrees, "REQ-010-S-1"), `feat(${TARGET}): review fix`, { [MATH_FILE]: MATH_GOOD.replace("n * 2", "n * 3") });
    return refusedLanding(repo);
  });
}

async function writeInvalidAllowFile(root: string): Promise<void> {
  await mkdir(dirname(join(root, ALLOW_FILE)), { recursive: true });
  await writeFile(join(root, ALLOW_FILE), MALFORMED_ALLOW);
}

const CHANGED = "export const helper = 2;\n";
const LATE = 'void Promise.reject(new Error("the cache did not close"));\nexport const helper = 1;\n';

describe("REQ-095/S-4 a refused landing", () => {
  it("REQ-095/S-4/AC-2 names the impacted test that fails, else the test command that ended badly", async () => {
    const [failed, late] = await Promise.all([landTestOnly(OLDER_TITLE, CHANGED), landTestOnly(OLDER_TITLE, LATE)]);
    for (const text of [failed.output, failed.reason]) {
      expect(text).toContain("impacted tests fails");
      expect(text).toContain(OLDER_FILE);
      expect(text).toContain(OLDER_TITLE);
      for (const passed of [PASSING_TITLE, "doubles", "halves"]) expect(text).not.toContain(passed);
    }
    for (const text of [late.output, late.reason]) {
      expect(text).toMatch(/impacted tests fails.*\bunit\b.*\b1\b/);
      expect(text).not.toContain("the cache did not close");
      expect(text).not.toContain(OLDER_TITLE);
    }
  });

  it("REQ-095/S-4/AC-4 canary: holds no half of a token that the title of the failed test holds", async () => {
    const [own, noRules] = await Promise.all([landBrokenCode(CUT_TOKEN), landTestOnly(`${OLDER_TITLE} ${CUT_TOKEN}`, CHANGED, writeInvalidAllowFile)]);
    for (const text of [own.output, own.reason]) {
      expect(text).toContain(RED_TEST_FILE);
      expect(text).toContain(HIDDEN);
    }
    for (const text of [noRules.output, noRules.reason]) {
      expect(text).toContain("impacted tests fails");
      expect(text).not.toContain(OLDER_FILE);
      expect(text).not.toContain(OLDER_TITLE);
    }
    for (const { output, records } of [own, noRules]) {
      for (const half of [START, END]) {
        expect(output).not.toContain(half);
        expect(records.includes(half), "a file under .factory/ holds a half of the token").toBe(false);
      }
    }
  });
});
