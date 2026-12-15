import { describe, expect, it } from "vitest";
import { type WorktreeGitInput, nestedRepoProblems, worktreeGitProblems, worktreeOf, worktreeProtectedPaths } from "../../../src/story/worktree-git.ts";

const ROOT = "/p/repo";
const WORKTREE = "/p/repo.worktrees/w";

const GOOD: WorktreeGitInput = {
  root: ROOT,
  worktree: WORKTREE,
  dotGit: { kind: "file", text: "gitdir: /p/repo/.git/worktrees/w\n" },
  gitDir: "/p/repo/.git/worktrees/w",
  backPointer: `${WORKTREE}/.git`,
};

describe("REQ-034/S-3 the worktree helpers", () => {
  it("REQ-034/S-3/AC-7 worktreeOf finds the main checkout and the worktree only in an absolute worktree path", () => {
    const found = { root: "/p/repo", worktree: "/p/repo.worktrees/REQ-1-S-1" };
    const paths = [
      "/p/repo.worktrees/REQ-1-S-1",
      "/p/repo.worktrees/REQ-1-S-1/packages/a",
      "/p/repo.worktrees/REQ-1-S-1/",
      "/p/a.worktrees/b/c.worktrees/d",
      "repo.worktrees/w",
      "a/repo.worktrees/w",
      "/p/repo.worktrees/",
      "/p/repo.worktrees",
      "/p/repo/w",
      "/.worktrees/w",
    ];
    expect(paths.map((path) => [path, worktreeOf(path)])).toEqual([
      [paths[0], found],
      [paths[1], found],
      [paths[2], found],
      [paths[3], { root: "/p/a.worktrees/b/c", worktree: "/p/a.worktrees/b/c.worktrees/d" }],
      [paths[4], undefined],
      [paths[5], undefined],
      [paths[6], undefined],
      [paths[7], undefined],
      [paths[8], undefined],
      [paths[9], undefined],
    ]);
  });

  it("REQ-034/S-3/AC-7 worktreeGitProblems names the reason of each tampered git entry in full", () => {
    const prefix = `the git entry of ${WORKTREE} `;
    const notFile = `${prefix}is not a regular file`;
    const notLine = `${prefix}is not a single \`gitdir:\` line`;
    const notRepo = `${prefix}does not name a worktree repository of the main checkout`;
    const notBack = `${prefix}is not the one its repository points back to`;
    const cases: readonly (readonly [string, WorktreeGitInput, string | undefined])[] = [
      ["valid", GOOD, undefined],
      ["no final newline", { ...GOOD, dotGit: { kind: "file", text: "gitdir: /p/repo/.git/worktrees/w" } }, undefined],
      ["empty name", { ...GOOD, gitDir: "/p/repo/.git/worktrees/" }, notRepo],
      ["no git dir", { ...GOOD, gitDir: undefined }, notRepo],
      ["another repository", { ...GOOD, gitDir: "/other/.git/worktrees/w" }, notRepo],
      ["slashed name", { ...GOOD, gitDir: "/p/repo/.git/worktrees/w/x" }, notRepo],
      ["other back pointer", { ...GOOD, backPointer: "/other/.git" }, notBack],
      ["folder", { ...GOOD, dotGit: { kind: "folder" } }, notFile],
      ["link", { ...GOOD, dotGit: { kind: "link" } }, notFile],
      ["absent", { ...GOOD, dotGit: undefined }, notFile],
      ["two lines", { ...GOOD, dotGit: { kind: "file", text: "gitdir: /p/repo/.git/worktrees/w\ngitdir: /x\n" } }, notLine],
      ["leading space", { ...GOOD, dotGit: { kind: "file", text: " gitdir: /p/repo/.git/worktrees/w\n" } }, notLine],
      ["nothing after", { ...GOOD, dotGit: { kind: "file", text: "gitdir:" } }, notLine],
      ["a space after", { ...GOOD, dotGit: { kind: "file", text: "gitdir: \n" } }, notLine],
    ];
    for (const [name, input, message] of cases) {
      const expected = message === undefined ? [] : [["WORKTREE_GIT_TAMPERED", message]];
      expect(
        worktreeGitProblems(input).map((p) => [p.code, p.message]),
        name,
      ).toEqual(expected);
    }
  });

  it("REQ-034/S-3/AC-7 protects the hooks copy only for a hooks folder outside .git, and names nested repositories in full", () => {
    const hooks = ["/p/repo/.githooks", "/p/repo/.git/hooks", "/p/repo/.git", "/p/repo", "/other/hooks"];
    expect(hooks.map((hooksDir) => worktreeProtectedPaths({ root: ROOT, worktree: WORKTREE, hooksDir }))).toEqual([
      [`${WORKTREE}/.gitmodules`, `${WORKTREE}/.githooks`],
      [`${WORKTREE}/.gitmodules`],
      [`${WORKTREE}/.gitmodules`],
      [`${WORKTREE}/.gitmodules`],
      [`${WORKTREE}/.gitmodules`],
    ]);

    const nested = (nestedGitPaths: readonly string[], gitmodules: string | undefined, rootGitmodules: string | undefined): string[][] =>
      nestedRepoProblems({ worktree: WORKTREE, nestedGitPaths, gitmodules, rootGitmodules }).map((p) => [p.code, p.message]);
    const holds = `the worktree ${WORKTREE} holds`;
    expect(nested(["a", "b"], undefined, undefined)).toEqual([["WORKTREE_NESTED_REPO", `${holds} nested git entries: a, b`]]);
    expect(nested([], "x", undefined)).toEqual([["WORKTREE_NESTED_REPO", `${holds} a .gitmodules that the main checkout does not have`]]);
    expect(nested([], "x", "x")).toEqual([]);
    expect(nested([], undefined, "x")).toEqual([]);
    expect(nested(["a", "b"], "x", "y")).toEqual([
      ["WORKTREE_NESTED_REPO", `${holds} nested git entries: a, b and a .gitmodules that the main checkout does not have`],
    ]);
  });
});
