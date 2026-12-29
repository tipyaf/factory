import { describe, expect, it } from "vitest";
import { cleanItems, filtersOff, indexEntries, joinStatus, unlisted, type BranchFacts, type CleanFacts, type WorktreeFacts } from "../../../src/story/clean.ts";
import { branchesLeft, itemLines, withCleanRepo } from "../../support/clean-repo.ts";
import { fx, git } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

/** An item as the story defines it. */
interface Item {
  readonly kind: "worktree" | "story-branch" | "integration-branch";
  readonly name: string;
  readonly remove: boolean;
  readonly reason: string;
}

function judge(facts: CleanFacts): readonly Item[] {
  return cleanItems(facts);
}

const STORY = "fx/REQ-010/S-1";
const OTHER = "fx/REQ-010/S-2";
const INTEGRATION = "fx/REQ-010/integration";

/** A branch that may go: the remote main branch holds it and its request. */
function branch(name: string, change: Partial<BranchFacts> = {}): BranchFacts {
  return { name, tip: "a".repeat(40), landed: name !== INTEGRATION, inMain: true, requestLanded: true, ...change };
}

/** A worktree of `/r.worktrees` that nothing keeps. */
function worktree(folder: string, held: string | null, change: Partial<WorktreeFacts> = {}): WorktreeFacts {
  return { path: `/r.worktrees/${folder}`, branch: held, headInMain: true, underWorktrees: true, keeps: [], reflogOnly: [], ...change };
}

function namesOf(items: readonly Item[], remove: boolean): string[] {
  return items.filter((item) => item.remove === remove).map((item) => item.name).sort();
}

function worktreeItem(items: readonly Item[], folder: string): Item | undefined {
  return items.find((item) => item.kind === "worktree" && item.name.endsWith(folder));
}

describe("cleanItems", () => {
  it("REQ-080/S-1/AC-4 keeps, with a reason, each branch that the remote main branch does not hold, and its integration branch", { timeout: 60_000 }, async () => {
    const cases: Readonly<Record<string, CleanFacts>> = {
      "a commit after the merge": { branches: [branch(STORY, { landed: false, inMain: false }), branch(INTEGRATION)], worktrees: [] },
      "merges that M does not have": {
        branches: [branch(STORY, { landed: false, inMain: false, requestLanded: false }), branch(INTEGRATION, { inMain: false, requestLanded: false })],
        worktrees: [],
      },
      "at the tip of M with no merge": {
        branches: [branch(STORY, { landed: false, requestLanded: false }), branch(INTEGRATION, { requestLanded: false })],
        worktrees: [],
      },
      "held by the main checkout": { branches: [branch(STORY), branch(INTEGRATION)], worktrees: [{ ...worktree("", STORY), path: "/r", underWorktrees: false }] },
    };
    for (const [name, facts] of Object.entries(cases)) {
      const items = judge(facts);
      expect(items.map((item) => [item.kind, item.name, item.remove]).sort(), name).toEqual([
        ["integration-branch", INTEGRATION, false],
        ["story-branch", STORY, false],
      ]);
      expect(items.filter((item) => item.reason.trim() === ""), name).toEqual([]);
    }
    // An integration branch alone is judged by its own facts.
    for (const change of [{ inMain: false }, { requestLanded: false }]) {
      expect(namesOf(judge({ branches: [branch(INTEGRATION, change)], worktrees: [] }), false), JSON.stringify(change)).toEqual([INTEGRATION]);
    }
    // git detaches the head of the main checkout during a bisect or a rebase, and the checkout still holds the branch: only a real repository shows it.
    const holds: Readonly<Record<string, readonly string[]>> = {
      "held by a bisect": ["bisect", "start", "main", `${STORY}~1`],
      "held by a rebase": ["rebase", "-q", "--force-rebase", "--exec", "false", `${STORY}~1`],
    };
    for (const [name, args] of Object.entries(holds)) {
      await withCleanRepo({ stories: ["S-1", "S-2"] }, async ({ root }) => {
        await git(["checkout", "-q", STORY], root);
        await run("git", args, root);
        expect((await run("git", ["branch", "-D", STORY], root)).code, `${name}: git refuses to delete the branch`).toBe(1);

        const result = await fx(["clean", "--apply"], root);
        expect.soft(await branchesLeft(root), `${name}: ${result.stdout}${result.stderr}`).toEqual([STORY, INTEGRATION]);
        const kept = itemLines(result.stdout).filter((item) => item.verb === "keep").map((item) => item.name);
        expect.soft(kept.sort(), name).toEqual([STORY, INTEGRATION]);
      });
    }
  });

  it("REQ-080/S-1/AC-4 keeps a detached worktree whose head M does not hold, and removes one that M holds only for a request that goes", () => {
    const facts = (...worktrees: WorktreeFacts[]): CleanFacts => ({ branches: [branch(INTEGRATION)], worktrees });
    const lost = worktreeItem(judge(facts(worktree("REQ-010-check", null, { headInMain: false }))), "REQ-010-check");
    expect(lost?.remove).toBe(false);
    expect(lost?.reason).not.toBe("");

    const items = judge(facts(worktree("REQ-010", null), worktree("REQ-010-check", null), worktree("REQ-0100-check", null)));
    expect(worktreeItem(items, "/REQ-010")?.remove).toBe(true);
    expect(worktreeItem(items, "REQ-010-check")?.remove).toBe(true);
    // The name of another request that starts with the same digits.
    expect(worktreeItem(items, "REQ-0100-check")?.remove ?? false).toBe(false);

    const stays: CleanFacts = { branches: [branch(STORY, { landed: false }), branch(INTEGRATION)], worktrees: [worktree("REQ-010-check", null)] };
    expect(worktreeItem(judge(stays), "REQ-010-check")?.remove ?? false).toBe(false);
  });

  it("REQ-080/S-1/AC-4 removes what M holds, and a worktree that something keeps keeps its branch and the integration branch", () => {
    const branches = [branch(STORY), branch(OTHER), branch(INTEGRATION)];
    const gone = judge({ branches, worktrees: [worktree("REQ-010-S-1", STORY, { reflogOnly: ["b".repeat(40)] })] });
    expect(gone).toHaveLength(4);
    expect(namesOf(gone, false)).toEqual([]);
    expect(worktreeItem(gone, "REQ-010-S-1")?.reason).toContain("bbbbbbb");

    const kept = judge({ branches, worktrees: [worktree("REQ-010-S-1", STORY, { keeps: ["untracked notes.txt", "ignored .env"] })] });
    expect(namesOf(kept, true)).toEqual([OTHER]);
    const item = worktreeItem(kept, "REQ-010-S-1");
    expect(item?.remove).toBe(false);
    expect(item?.reason).toContain("untracked notes.txt");
    expect(item?.reason).toContain("ignored .env");
  });
});

describe("filtersOff", () => {
  it("REQ-080/S-1/AC-3 turns off every driver that a key names, after the settings the environment already gives", () => {
    const env = filtersOff("filter.lfs.required\0filter.a.b=c.process\0filter.a.b=c.clean\0filter..clean\0filter.clean\0", 2);
    // three drivers, `lfs`, `a.b=c` and the one with an empty name: four settings each
    expect([env["GIT_CONFIG_COUNT"], env["GIT_CONFIG_PARAMETERS"]]).toEqual(["14", ""]);
    expect([2, 3, 4, 5, 6].map((at) => [env[`GIT_CONFIG_KEY_${String(at)}`], env[`GIT_CONFIG_VALUE_${String(at)}`]])).toEqual([
      ["filter.lfs.clean", ""],
      ["filter.lfs.smudge", ""],
      ["filter.lfs.process", ""],
      ["filter.lfs.required", "false"],
      ["filter.a.b=c.clean", ""],
    ]);
    expect(env["GIT_CONFIG_KEY_10"]).toBe("filter..clean");
  });
});

describe("the files on the disk against the index", () => {
  it("REQ-080/S-1/AC-3 reads the entries of the index, a path with a tab and a side of a conflict included", () => {
    expect(indexEntries("100755 abc 0\ta\tb\0" + "100644 def 2\tc\0")).toEqual([
      { mode: "100755", blob: "abc", stage: 0, path: "a\tb" },
      { mode: "100644", blob: "def", stage: 2, path: "c" },
    ]);
  });

  it("REQ-080/S-1/AC-3 takes another spelling of a tracked file for that file, and a second name of it for another file", () => {
    const files = [
      { path: "A.txt", id: "1:1", links: 1 },
      { path: "link-of-b", id: "1:2", links: 2 },
      { path: "new", id: "1:3", links: 1 },
      { path: "b", id: "1:2", links: 2 },
    ];
    expect(unlisted(files, new Set(["a.txt", "b"]), new Set(["1:1", "1:2"]))).toEqual(["link-of-b", "new"]);
  });

  it("REQ-080/S-1/AC-3 adds each difference once: not what git names, nor what lies in a folder it names", () => {
    const joined = joinStatus("R  new\0old\0?? dir/\0 M a\0", ["a", "b"], ["dir/x", "new", "c"]);
    expect(joined).toBe("R  new\0old\0?? dir/\0 M a\0 M b\0?? c\0");
  });
});
