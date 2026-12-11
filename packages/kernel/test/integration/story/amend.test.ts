import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, git, jsonLines, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const REASON = "AC-1 held before any code";

async function edit(root: string, change: (text: string) => string): Promise<string> {
  const text = change(await readFile(join(root, STORY), "utf8"));
  await writeFile(join(root, STORY), text);
  return text;
}

describe("REQ-016/S-3 fx spec amend", () => {
  it("REQ-016/S-3/AC-2 re-gates, commits on the integration branch and records the amendment", async () => {
    await withStoryRepo(async (repo) => {
      const edited = await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const head = await git(["rev-parse", "HEAD"], repo.root);
      const gatesBefore = (await jsonLines(repo.root, GATES)).length;

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const added = (await jsonLines(repo.root, GATES)).slice(gatesBefore);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([
        ["specs", "REQ-010/S-1", "pass"],
        ["specs", "REQ-010/S-2", "pass"],
      ]);

      const amendments = await jsonLines(repo.root, AMENDMENTS);
      expect(amendments).toHaveLength(1);
      const amendment = amendments[0] ?? {};
      expect(amendment["reason"]).toBe(REASON);
      expect(amendment["target"]).toBe(TARGET);
      expect(amendment["by"]).toBe("Ada");
      expect(amendment["files"]).toContain(STORY);
      expect(amendment["regated"]).toEqual(["REQ-010/S-1", "REQ-010/S-2"]);

      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010/S-1): amend");
      expect(await git(["show", `${BRANCH}:${STORY}`], repo.root)).toBe(edited.trim());
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(head);
      expect(await git(["rev-parse", "--abbrev-ref", "HEAD"], repo.root)).toBe("main");
      expect(await readFile(join(repo.root, STORY), "utf8")).toBe(edited);
    });
  });

  it("REQ-016/S-3/AC-2 refuses a short reason and an amendment with no changed file", async () => {
    await withStoryRepo(async (repo) => {
      const nothing = await fx(["spec", "amend", TARGET, "--reason", REASON, "--json"], repo.root);
      expect(nothing.code, nothing.stdout + nothing.stderr).toBe(1);
      expect(() => JSON.parse(nothing.stdout) as unknown).not.toThrow();
      expect(nothing.stdout).toContain("AMEND_NOTHING");

      await edit(repo.root, (text) => text.replace("Double and half.\n", "Double and half. Halving rounds down.\n"));
      const short = await fx(["spec", "amend", TARGET, "--reason", "  typo    "], repo.root);
      expect(short.code, short.stdout + short.stderr).toBe(1);
      expect(short.stdout + short.stderr).toContain("AMEND_REASON");
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
    });
  });

  it("REQ-016/S-3/AC-3 refuses a broken amendment without recording or committing it", async () => {
    await withStoryRepo(async (repo) => {
      await edit(repo.root, (text) => text.replace("When it is used\n", ""));

      const result = await fx(["spec", "amend", TARGET, "--reason", REASON], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("AC_STRUCTURE");
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
    });
  });
});
