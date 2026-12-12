import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, git, jsonLines, REQ, STEPS, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const OLD_BRANCH = "fx/REQ-010/integration";
const LOT_BRANCH = "fx/REQ-999/integration";
const STORY_2 = `${REQ}/stories/S-2.md`;
const NOTES = `${REQ}/notes.md`;
const REASON ="AC-1 holds among others";

async function edit(root: string, path: string, change: (text: string) => string): Promise<string> {
  const text = change(await readFile(join(root, path), "utf8"));
  await writeFile(join(root, path), text);
  return text;
}

function lines(text: string): Record<string, unknown>[] {
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("REQ-020/S-5 fx spec amend on the lot's branch", () => {
  it("REQ-020/S-5/AC-2 refuses a merged request's branch and amends on the lot's branch with --on", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target: TARGET, step: "landed" });
      await git(["add", "-A"], repo.root);
      await git(["commit", "-q", "-m", "land"], repo.root);
      await git(["branch", OLD_BRANCH, "main"], repo.root);
      const oldTip = await git(["rev-parse", OLD_BRANCH], repo.root);
      const edited = await edit(repo.root, STORY, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const gatesBefore = (await jsonLines(repo.root, GATES)).length;

      const refused = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      const output = refused.stdout + refused.stderr;
      expect(output).toContain("AMEND_BRANCH_MERGED");
      expect(output).toContain(OLD_BRANCH);
      expect(output).toContain("--on");
      expect(await jsonLines(repo.root, GATES)).toHaveLength(gatesBefore);
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      expect(await git(["rev-parse", OLD_BRANCH], repo.root)).toBe(oldTip);

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON, "--on", "REQ-999"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", LOT_BRANCH], repo.root)).toBe("spec(REQ-010/S-1): amend");
      expect(await git(["show", `${LOT_BRANCH}:${STORY}`], repo.root)).toBe(edited.trim());
      const committed = lines(await git(["show", `${LOT_BRANCH}:${AMENDMENTS}`], repo.root));
      const last = committed.at(-1) ?? {};
      expect(last["target"]).toBe(TARGET);
      expect(last["reason"]).toBe(REASON);
      expect(await git(["rev-parse", OLD_BRANCH], repo.root)).toBe(oldTip);
    });
  });

  it("REQ-020/S-5/AC-3 records only the files of its own amendment", async () => {
    await withStoryRepo(async (repo) => {
      await edit(repo.root, STORY, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const first = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(first.code, first.stdout + first.stderr).toBe(0);

      await edit(repo.root, STORY_2, (text) => text.replace("Square.\n", "Square. Squaring a negative gives a positive.\n"));
      const second = await fx(["spec", "amend", "REQ-010/S-2", "--reason", "AC-1 states its input"], repo.root);
      expect(second.code, second.stdout + second.stderr).toBe(0);

      const last = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(last["files"]).toEqual([STORY_2]);
    });
  });

  it("REQ-020/S-5/AC-3 does not list again a deletion already committed on the destination", async () => {
    await withStoryRepo(
      async (repo) => {
        await rm(join(repo.root, NOTES));
        await edit(repo.root, STORY, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
        const first = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
        expect(first.code, first.stdout + first.stderr).toBe(0);

        await edit(repo.root, STORY_2, (text) => text.replace("Square.\n", "Square. Squaring a negative gives a positive.\n"));
        const second = await fx(["spec", "amend", "REQ-010/S-2", "--reason", "AC-1 states its input"], repo.root);
        expect(second.code, second.stdout + second.stderr).toBe(0);

        const last = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
        expect(last["files"]).toEqual([STORY_2]);
      },
      { [NOTES]: "notes\n" },
    );
  });

  it("REQ-020/S-5/AC-2 records no amendment when the commit on the lot's branch fails", async () => {
    await withStoryRepo(async (repo) => {
      await edit(repo.root, STORY, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      await mkdir(join(repo.root, ".git/refs/heads/fx/REQ-999"), { recursive: true });
      await writeFile(join(repo.root, ".git/refs/heads/fx/REQ-999/integration.lock"), "");

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON, "--on", "REQ-999"], repo.root);
      expect(result.code, result.stdout + result.stderr).not.toBe(0);
      expect(await git(["branch", "--list", LOT_BRANCH], repo.root)).toBe("");
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
    });
  });
});
