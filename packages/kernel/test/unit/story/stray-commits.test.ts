import { describe, expect, it } from "vitest";
import { strayStoryCommits, type JudgedCommit, type PathRights } from "../../../src/story/adopt.ts";

const T = "REQ-010/S-1";
const RIGHTS: PathRights = { target: T, componentPath: "packages/kernel", developer: ["packages/kernel/src/**"], red: ["docs/fixture.md"] };
const SOURCE = "packages/kernel/src/math.ts";
const UNIT_TEST = "packages/kernel/test/unit/math.test.ts";
const HOST = "packages/kernel/test/integration/host";

function commit(letter: string, subject: string, paths: readonly string[], parents = 1): JudgedCommit {
  return { commit: letter.repeat(40), subject, parents, paths };
}

function stray(from: JudgedCommit, outside: readonly string[]): unknown {
  return { commit: from.commit, subject: from.subject, outside };
}

describe("REQ-078/S-2 the commits that change a path their author may not write", () => {
  it("REQ-078/S-2/AC-1 gives one entry per refused commit, in order, with its refused paths only", () => {
    const red = commit("1", `test(${T}): red`, [UNIT_TEST, "docs/fixture.md"]);
    const redSource = commit("2", `test(${T}): red`, [UNIT_TEST, SOURCE]);
    const review = commit("3", `test(${T}): review`, [UNIT_TEST, SOURCE]);
    const fix = commit("4", `feat(${T}): review fix`, [SOURCE, `${HOST}/a.test.ts`]);
    const chore = commit("5", "chore: stray", [".github/workflows/ci.yml"]);
    const docs = commit("6", "docs: a word", [UNIT_TEST]);
    const declaration = commit("7", "test: host", [`${HOST}/y.d.css.ts`]);
    const merge = commit("8", "merge main", [], 2);
    const octopus = commit("9", "merge all", [], 3);
    expect(strayStoryCommits([red, redSource, review, fix, chore, docs, declaration, merge, octopus], RIGHTS)).toEqual([
      stray(redSource, [SOURCE]),
      stray(review, [SOURCE]),
      stray(chore, [".github/workflows/ci.yml"]),
      stray(docs, [UNIT_TEST]),
      stray(declaration, [`${HOST}/y.d.css.ts`]),
      stray(octopus, []),
    ]);
  });

  it("REQ-078/S-2/AC-1 gives the red alone its paths outside the test folder, and a subject of another story no right of the test author", () => {
    const outsideRed = ["docs/fixture.md"];
    const dispute = commit("1", `test(${T}): dispute 1`, [UNIT_TEST, ...outsideRed]);
    const review = commit("2", `test(${T}): review`, outsideRed);
    const other = commit("3", "test(REQ-010/S-2): red", [UNIT_TEST, SOURCE]);
    const sibling = commit("4", `test(${T}): red`, ["packages/kernel/test-other/a.ts"]);
    expect(strayStoryCommits([dispute, review, other, sibling], RIGHTS)).toEqual([
      stray(dispute, outsideRed),
      stray(review, outsideRed),
      stray(other, [UNIT_TEST]),
      stray(sibling, ["packages/kernel/test-other/a.ts"]),
    ]);
  });
});
