import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, greenDone, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const STATE_FILES = [STEPS, ".factory/state/overrides.jsonl", ".factory/state/gates.jsonl"];
const REASON = "the proof cites a host test";

async function stateTexts(repo: StoryRepo): Promise<string[]> {
  return Promise.all(STATE_FILES.map((file) => readFile(join(repo.root, file), "utf8").catch(() => "")));
}

async function refusedCorrection(repo: StoryRepo): Promise<string> {
  const before = await stateTexts(repo);
  const result = await fx(["story", "correct", TARGET, "--reason", REASON, "--cause", "test"], repo.root);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(await stateTexts(repo)).toEqual(before);
  return result.stdout + result.stderr;
}

describe("REQ-049/S-3 fx story correct gives the retry route for an unlanded reviewed story", () => {
  it("REQ-049/S-3/AC-4 without an open defect the message is today's, with one it names retry --new-review", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const finding = { title: "One does not double", severity: "medium", criterion: `${TARGET}/AC-1`, proof: { command: "exit 1", output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      const first = await refusedCorrection(repo);
      expect(first).toContain("CORRECT_NOT_LANDED");
      expect(first).toContain(`${TARGET} has not landed: correct it with fx story retry or fx gate override`);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "review_red_failed", problems: [] });
      const second = await refusedCorrection(repo);
      expect(second).toContain("CORRECT_NOT_LANDED");
      expect(second).toContain(`fx story retry ${TARGET}`);
      expect(second).toContain("--new-review");
    });
  });
});
