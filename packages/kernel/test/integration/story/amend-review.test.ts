import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, git, greenDone, MATH_FILE, PROJECT_FILES, STEPS, STORY, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const BRANCH = "fx/REQ-010/integration";
const REASON = "AC-1 held before any code";
const AMENDED = `amended ${TARGET}: 1 files, re-gated REQ-010/S-1, REQ-010/S-2`;

interface Setup {
  /** The `at` of the appended review, if any. */
  readonly reviewAt: string | undefined;
  /** The text of `steps.jsonl` before the amendment. */
  readonly before: string;
}

/** `greenDone`, then a review of REQ-010/S-1 with one `fix` finding (unless `review` is false), then the story amended. */
async function setUp(repo: StoryRepo, review = true): Promise<Setup> {
  await greenDone(repo);
  let reviewAt: string | undefined;
  if (review) {
    reviewAt = new Date().toISOString();
    const finding = {
      title: "Double is not a whole number",
      severity: "high",
      criterion: `${TARGET}/AC-1`,
      proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "expected 3, got 2.5" },
      class: "fix",
    };
    await appendLine(repo.root, STEPS, { at: reviewAt, level: "L0", target: TARGET, step: "review", findings: [finding] });
  }
  const text = await readFile(join(repo.root, STORY), "utf8");
  await writeFile(join(repo.root, STORY), text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
  return { reviewAt, before: await readFile(join(repo.root, STEPS), "utf8") };
}

function lastLine(stdout: string): string {
  return stdout.trim().split("\n").at(-1) ?? "";
}

describe("REQ-036/S-2 fx spec amend supersedes the reviews", () => {
  it("REQ-036/S-2/AC-2 writes the review_superseded record and commits it with the amendment", async () => {
    await withStoryRepo(async (repo) => {
      const { reviewAt, before } = await setUp(repo);

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lastLine(result.stdout)).toBe(`${AMENDED}, review superseded ${TARGET}`);

      const after = await readFile(join(repo.root, STEPS), "utf8");
      expect(after.startsWith(before)).toBe(true);
      const added = after.slice(before.length).split("\n").filter((row) => row !== "");
      expect(added).toHaveLength(1);
      const record = JSON.parse(added[0] ?? "{}") as Record<string, unknown>;
      expect(record).toMatchObject({ target: TARGET, step: "review_superseded", source: "amend", reason: REASON });
      expect(record["reviewAt"]).toBe(reviewAt);

      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010/S-1): amend");
      const committed = (await git(["show", `${BRANCH}:${STEPS}`], repo.root)).split("\n");
      expect(committed).toContain(added[0]);

      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(`${TARGET}: next step review`);
    }, REVIEW_ON);
  });

  it("REQ-036/S-2/AC-2 the JSON output lists the superseded targets, and a refused amendment writes no record", async () => {
    await withStoryRepo(async (repo) => {
      await setUp(repo);
      const result = await fx(["--json", "spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const output = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(output["superseded"]).toEqual([TARGET]);
    }, REVIEW_ON);

    await withStoryRepo(async (repo) => {
      const { before } = await setUp(repo);
      const result = await fx(["spec", "amend", TARGET, "--reason", "short"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("AMEND_REASON");
      expect(await readFile(join(repo.root, STEPS), "utf8")).toBe(before);
    }, REVIEW_ON);
  });

  it("REQ-036/S-2/AC-2 a story with no review gets no record and an empty superseded list", async () => {
    await withStoryRepo(async (repo) => {
      const { before } = await setUp(repo, false);
      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(lastLine(result.stdout)).toBe(AMENDED);
      expect(await readFile(join(repo.root, STEPS), "utf8")).toBe(before);
    }, REVIEW_ON);

    await withStoryRepo(async (repo) => {
      await setUp(repo, false);
      const result = await fx(["--json", "spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const output = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(output["superseded"]).toEqual([]);
    }, REVIEW_ON);
  });
});
