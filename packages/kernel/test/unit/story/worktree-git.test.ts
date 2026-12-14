import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as worktreeGit from "../../../src/story/worktree-git.ts";

/** The worktree's `.git` entry as read without following a link; `undefined` when it does not exist. */
type DotGit = { readonly kind: "file"; readonly text: string } | { readonly kind: "link" | "folder" } | undefined;

interface CheckInput {
  readonly root: string;
  readonly worktree: string;
  readonly dotGit: DotGit;
  readonly gitDir: string | undefined;
  readonly backPointer: string | undefined;
}

const GOOD: CheckInput = {
  root: "/r",
  worktree: "/r.worktrees/W",
  dotGit: { kind: "file", text: "gitdir: /r/.git/worktrees/W\n" },
  gitDir: "/r/.git/worktrees/W",
  backPointer: "/r.worktrees/W/.git",
};

const { worktreeGitProblems, worktreeOf } = worktreeGit as unknown as {
  readonly worktreeGitProblems: (input: CheckInput) => readonly Problem[];
  readonly worktreeOf: (path: string) => { readonly root: string; readonly worktree: string } | undefined;
};

function problems(input: CheckInput): readonly Problem[] {
  return worktreeGitProblems(input);
}

describe("REQ-026/S-6 only a worktree's own repository passes the check", () => {
  it("REQ-026/S-6/AC-3 the worktree's own repository has no problem", () => {
    expect(problems(GOOD)).toEqual([]);
    expect(problems({ ...GOOD, dotGit: { kind: "file", text: "gitdir: /r/.git/worktrees/W" } })).toEqual([]);
  });

  it("REQ-026/S-6/AC-3 a redirected, rewritten or replaced .git is one WORKTREE_GIT_TAMPERED problem", () => {
    const cases: Record<string, CheckInput> = {
      "gitDir inside the worktree": { ...GOOD, gitDir: "/r.worktrees/W/x" },
      "gitDir the main repository": { ...GOOD, gitDir: "/r/.git" },
      "back pointer elsewhere": { ...GOOD, backPointer: "/elsewhere/.git" },
      "no gitDir": { ...GOOD, gitDir: undefined },
      "a second line": { ...GOOD, dotGit: { kind: "file", text: "gitdir: /r/.git/worktrees/W\n[core]\n" } },
      "a link": { ...GOOD, dotGit: { kind: "link" } },
      "a folder": { ...GOOD, dotGit: { kind: "folder" } },
      missing: { ...GOOD, dotGit: undefined },
    };
    for (const [name, input] of Object.entries(cases)) {
      const found = problems(input);
      expect(found.map((problem) => problem.code), name).toEqual(["WORKTREE_GIT_TAMPERED"]);
      expect(found[0]?.message, name).toContain("/r.worktrees/W");
    }
  });

  it("REQ-026/S-6/AC-3 worktreeOf places a folder in its worktree, and nothing else", () => {
    expect(worktreeOf("/p/repo.worktrees/REQ-1-S-1/packages")).toEqual({ root: "/p/repo", worktree: "/p/repo.worktrees/REQ-1-S-1" });
    expect(worktreeOf("/p/repo")).toBeUndefined();
    expect(worktreeOf("/p/.worktrees/W")).toBeUndefined();
  });
});
