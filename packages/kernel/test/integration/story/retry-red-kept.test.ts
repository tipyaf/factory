import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  STORY,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const OVERRIDES = ".factory/state/overrides.jsonl";
const GATES = ".factory/state/gates.jsonl";
const REASON = "the story text was amended after the red";
const ORIGINAL = PROJECT_FILES[STORY] ?? "";
const BODY_AMENDED = ORIGINAL.replace("## Behaviour\nDouble and half.", "## Behaviour\nDouble and half.\nBoth keep the sign of the number.");
const FRONT_MATTER_AMENDED = ORIGINAL.replace("  - packages/kernel/src/math.ts", "  - packages/kernel/src/math.ts\n  - packages/kernel/src/extra.ts");

async function openDefect(repo: StoryRepo): Promise<void> {
  await sleep(10);
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
  await sleep(10);
}

async function counts(root: string): Promise<number[]> {
  return [(await jsonLines(root, OVERRIDES)).length, (await jsonLines(root, GATES)).length, (await jsonLines(root, STEPS)).length];
}

describe("REQ-049/S-5 fx story retry of a story amended after its red", () => {
  it("REQ-049/S-5/AC-3 a body change is refused RETRY_RED_KEPT, --keep-red and a front-matter change clear the defect", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      expect(ORIGINAL).not.toBe("");
      expect(BODY_AMENDED).not.toBe(ORIGINAL);
      expect(FRONT_MATTER_AMENDED).not.toBe(ORIGINAL);

      // (a) a sentence added to the Behaviour, the retry is refused and writes nothing.
      await writeFile(join(repo.root, STORY), BODY_AMENDED);
      await openDefect(repo);
      const before = await counts(repo.root);
      const refused = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.stdout + refused.stderr).toContain("RETRY_RED_KEPT");
      expect(await counts(repo.root)).toEqual(before);

      // (c) the same change, acknowledged with --keep-red.
      const kept = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec", "--keep-red"], repo.root);
      expect(kept.code, kept.stdout + kept.stderr).toBe(0);
      expect(kept.stdout).toContain("defect cleared");

      // (b) the body as the red read it, the front matter changed only.
      await writeFile(join(repo.root, STORY), FRONT_MATTER_AMENDED);
      await openDefect(repo);
      const frontMatter = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(frontMatter.code, frontMatter.stdout + frontMatter.stderr).toBe(0);
      expect(frontMatter.stdout).toContain("defect cleared");
    });
  });

  it("REQ-049/S-5/AC-3 a story amended between start and red is compared with the text its red was written for", async () => {
    await withStoryRepo(async (repo) => {
      const red = await fakeClaude(join(repo.root, "..", "fake-red"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const started = await fx(["story", "start", TARGET], repo.root, red.env);
      expect(started.code, started.stdout + started.stderr).toBe(0);
      await writeFile(join(repo.root, STORY), BODY_AMENDED);
      expect(await readFile(join(repo.root, STORY), "utf8")).toContain("Both keep the sign of the number.");
      const redRun = await fx(["story", "red", TARGET], repo.root, red.env);
      expect(redRun.code, redRun.stdout + redRun.stderr).toBe(0);
      const green = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const greenRun = await fx(["story", "green", TARGET], repo.root, green.env);
      expect(greenRun.code, greenRun.stdout + greenRun.stderr).toBe(0);

      // (d) no change after the red: the retry is not asked.
      await openDefect(repo);
      const retry = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      expect(retry.stdout).toContain("defect cleared");

      // A body change after that red is still asked.
      await writeFile(join(repo.root, STORY), BODY_AMENDED.replace("Both keep the sign", "Both keep the sign and the type"));
      await openDefect(repo);
      const asked = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(asked.code, asked.stdout + asked.stderr).toBe(1);
      expect(asked.stdout + asked.stderr).toContain("RETRY_RED_KEPT");
    });
  });

  it("REQ-049/S-5/AC-3 the restart the RETRY_RED_KEPT refusal names writes the red again for a story file edited in place", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);

      // (a) the story file of the main checkout edited after the red, not committed by fx spec amend.
      await writeFile(join(repo.root, STORY), BODY_AMENDED);
      await openDefect(repo);
      const refused = await fx(["story", "retry", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.stdout + refused.stderr).toContain("RETRY_RED_KEPT");
      expect(refused.stdout + refused.stderr).toContain(`fx story restart ${TARGET}`);

      // The remedy the refusal names must not send the person back to the retry.
      const restart = await fx(["story", "restart", TARGET, "--reason", REASON, "--cause", "spec"], repo.root);
      expect(restart.stdout + restart.stderr).not.toContain("RESTART_NOTHING");
      expect(restart.code, restart.stdout + restart.stderr).toBe(0);
      expect(restart.stdout).toContain(`restarted ${TARGET}`);
    });
  });
});
