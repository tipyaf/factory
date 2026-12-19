import { describe, expect, it } from "vitest";
import { roundTestEdits } from "../../../src/story/fix.ts";

interface Found {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

const IMPORTS = 'import { expect, it } from "vitest";\n';

function call(title: string, body: string): string {
  return `it("${title}", () => { ${body} })`;
}

/** A test file: the imports, then each call on its own line with its `;`. */
function file(calls: readonly string[], top = IMPORTS): string {
  return top + calls.map((item) => `${item};\n`).join("");
}

function result(file: string, tests: readonly (readonly [string, string])[]): { file: string; tests: { title: string; status: string }[] } {
  return { file, tests: tests.map(([title, status]) => ({ title, status })) };
}

describe("REQ-029/S-2 roundTestEdits: removed tests and files", () => {
  const A1 = "REQ-010/S-1/AC-1 keeps the first of a";
  const A2 = "REQ-010/S-1/AC-1 drops the second of a";
  const A3 = "REQ-010/S-1/AC-1 adds a third to a";
  const B1 = "REQ-010/S-1/AC-1 only test of b";
  const D1 = "REQ-010/S-1/AC-1 twice in d";

  it("REQ-029/S-2/AC-1 refuses a removed test, a removed file and one of two identical calls, in path order", () => {
    const head = {
      "a.test.ts": file([call(A1, "expect(1).toBe(1);"), call(A2, "expect(2).toBe(2);")]),
      "b.test.ts": file([call(B1, "expect(3).toBe(3);")]),
      "d.test.ts": file([call(D1, "expect(4).toBe(4);"), call(D1, "expect(4).toBe(4);")]),
    };
    const sources = {
      "a.test.ts": file([call(A1, "expect(1).toBe(1);"), call(A3, "expect(5).toBe(6);")]),
      "d.test.ts": file([call(D1, "expect(4).toBe(4);")]),
    };
    const results = [result("a.test.ts", [[A1, "passed"], [A3, "failed"]]), result("d.test.ts", [[D1, "passed"]])];
    const edits = roundTestEdits({ head, sources, results, criteria: ["REQ-010/S-1/AC-1"] });
    expect(edits.problems.map((problem: Found) => [problem.code, problem.path])).toEqual([
      ["ROUND_TEST_REMOVED", "a.test.ts"],
      ["ROUND_TEST_REMOVED", "b.test.ts"],
      ["ROUND_TEST_REMOVED", "d.test.ts"],
    ]);
    expect(edits.problems[0]?.message).toContain(A2);
    expect(edits.problems[1]?.message).toContain("b.test.ts");
    expect(edits.problems[2]?.message).toContain(D1);
    expect(edits.problems.some((problem: Found) => problem.message.includes(A1) || problem.message.includes(A3))).toBe(false);
    expect(edits.changed).toEqual([]);
    expect(edits.support).toEqual([]);
  });

  it("REQ-029/S-2/AC-1 refuses a deleted helper or fixture as a removed file", () => {
    const head = { "support/helper.ts": "export const ONE = 1;\n", "fixtures/data.json": "{}\n" };
    const edits = roundTestEdits({ head, sources: {}, results: [], criteria: [] });
    expect(edits.problems.map((problem: Found) => [problem.code, problem.path])).toEqual([
      ["ROUND_TEST_REMOVED", "fixtures/data.json"],
      ["ROUND_TEST_REMOVED", "support/helper.ts"],
    ]);
    expect(edits.support).toEqual([]);
  });
});

describe("REQ-029/S-2 roundTestEdits: changed tests", () => {
  const C1 = "REQ-010/S-1/AC-2 first changed";
  const C2 = "REQ-010/S-1/AC-2 second changed";
  const C3 = "REQ-010/S-1/AC-1 third changed";

  it("REQ-029/S-2/AC-2 accepts only a changed test that fails and names a finding's criterion", () => {
    const head = { "c.test.ts": file([call(C1, "expect(1).toBe(1);"), call(C2, "expect(2).toBe(2);"), call(C3, "expect(3).toBe(3);")]) };
    const sources = { "c.test.ts": file([call(C1, "expect(1).toBe(0);"), call(C2, "expect(2).toBeTruthy();"), call(C3, "expect(3).toBe(0);")]) };
    const results = [result("c.test.ts", [[C1, "failed"], [C2, "passed"], [C3, "failed"]])];
    const edits = roundTestEdits({ head, sources, results, criteria: ["REQ-010/S-1/AC-2"] });
    expect(edits.problems.map((problem: Found) => [problem.code, problem.path])).toEqual([
      ["ROUND_TEST_CHANGED", "c.test.ts"],
      ["ROUND_TEST_CHANGED", "c.test.ts"],
    ]);
    expect(edits.problems[0]?.message).toContain(C2);
    expect(edits.problems[1]?.message).toContain(C3);
    expect(edits.problems.some((problem: Found) => problem.message.includes(C1))).toBe(false);
    expect(edits.changed).toEqual([{ file: "c.test.ts", title: C1 }]);
    expect(edits.support).toEqual([]);
  });

  it("REQ-029/S-2/AC-2 refuses a changed test with no result and lets an unchanged failing test through", () => {
    const unrun = "REQ-010/S-1/AC-2 changed and not run";
    const same = "REQ-010/S-1/AC-1 unchanged and failing";
    const head = { "c.test.ts": file([call(unrun, "expect(1).toBe(1);"), call(same, "expect(2).toBe(2);")]) };
    const sources = { "c.test.ts": file([call(unrun, "expect(1).toBe(0);"), call(same, "expect(2).toBe(2);")]) };
    const results = [result("c.test.ts", [[same, "failed"]])];
    const edits = roundTestEdits({ head, sources, results, criteria: ["REQ-010/S-1/AC-2", "REQ-010/S-1/AC-1"] });
    expect(edits.problems.map((problem: Found) => [problem.code, problem.path])).toEqual([["ROUND_TEST_CHANGED", "c.test.ts"]]);
    expect(edits.problems[0]?.message).toContain(unrun);
    expect(edits.changed).toEqual([]);
  });
});

describe("REQ-029/S-2 roundTestEdits: support changes", () => {
  const T = "REQ-010/S-1/AC-2 halves";
  const EACH = 'it.each([1, 2])("REQ-010/S-1/AC-1 each %i", (n) => { expect(n).toBe(n); })';

  it("REQ-041/S-4/AC-4 (REQ-029/S-2/AC-3) lists what changed outside the test calls and refuses only the removed it.each call", () => {
    const head = {
      "a.test.ts": file([call(T, "expect(1).toBe(1);")]),
      "b.test.ts": file([call(T, "expect(2).toBe(2);")]),
      "c.test.ts": file([EACH, call(T, "expect(3).toBe(3);")]),
      "f.test.ts": file([call(T, "expect(4).toBe(4);")]),
      "support/helper.ts": "export const ONE = 1;\n",
    };
    const sources = {
      "a.test.ts": file([call(T, "expect(1).toBe(1);")], `${IMPORTS}vi.mock("../../src/math.ts");\n`),
      "b.test.ts": file([call(T, "expect(2).toBe(0);")]),
      "c.test.ts": file([call(T, "expect(3).toBe(3);")]),
      "f.test.ts": file([call(T, "expect(4).toBe(4);")]),
      "support/helper.ts": "export const ONE = 2;\n",
      "support/new-helper.ts": "export const TWO = 2;\n",
      "e.test.ts": file([call("REQ-010/S-1/AC-2 halves again", "expect(5).toBe(0);")]),
    };
    const results = [
      result("a.test.ts", [[T, "passed"]]),
      result("b.test.ts", [[T, "failed"]]),
      result("c.test.ts", [[T, "passed"]]),
      result("e.test.ts", [["REQ-010/S-1/AC-2 halves again", "failed"]]),
      result("f.test.ts", [[T, "passed"]]),
    ];
    const edits = roundTestEdits({ head, sources, results, criteria: ["REQ-010/S-1/AC-2"] });
    expect(edits.support).toEqual(["a.test.ts", "support/helper.ts", "support/new-helper.ts"]);
    expect(edits.problems.map((problem: Found) => [problem.code, problem.path])).toEqual([["ROUND_TEST_REMOVED", "c.test.ts"]]);
    expect(edits.problems[0]?.message).toContain("REQ-010/S-1/AC-1 each %i");
    expect(edits.changed).toEqual([{ file: "b.test.ts", title: T }]);
  });

  it("REQ-029/S-2/AC-3 does not list a file whose text outside the calls only changed in whitespace", () => {
    const head = { "a.test.ts": file([call(T, "expect(1).toBe(1);")]) };
    const sources = { "a.test.ts": `\n${IMPORTS}\n\n  ${call(T, "expect(1).toBe(1);")} ;\n\n` };
    const edits = roundTestEdits({ head, sources, results: [result("a.test.ts", [[T, "passed"]])], criteria: [] });
    expect(edits.support).toEqual([]);
    expect(edits.problems).toEqual([]);
  });
});

describe("REQ-041/S-5 roundTestEdits: the refusals say what to do", () => {
  const PATH = "packages/kernel/test/unit/math.test.ts";
  const ROUNDS = "REQ-010/S-1/AC-1 rounds";
  const KEEPS = "REQ-010/S-1/AC-1 keeps integers";
  const MERGED = "REQ-010/S-1/AC-1 rounds and keeps integers";
  const HEAD = { [PATH]: file([call(ROUNDS, "expect(Math.round(1.4)).toBe(1);"), call(KEEPS, "expect(Math.round(2)).toBe(2);")]) };
  const RESTORE_TEST = "; restore it as it was and add a new test instead";
  const RESTORE_FILE = "; restore the file and add new tests in a new file";

  function ending(message: string, suffix: string): string {
    return message.slice(-suffix.length);
  }

  it("REQ-041/S-5/AC-2 (a) a merge of two tests ends each removal with restore it and add a new test", () => {
    const sources = { [PATH]: file([call(MERGED, "expect(Math.round(1.4)).toBe(1); expect(Math.round(2)).toBe(2);")]) };
    const results = [result(PATH, [[MERGED, "passed"]])];
    const edits = roundTestEdits({ head: HEAD, sources, results, criteria: ["REQ-010/S-1/AC-1"] });
    expect(edits.problems.map((problem: Found) => problem.code)).toEqual(["ROUND_TEST_REMOVED", "ROUND_TEST_REMOVED"]);
    for (const problem of edits.problems) expect(ending(problem.message, RESTORE_TEST)).toBe(RESTORE_TEST);
  });

  it("REQ-041/S-5/AC-2 (b) a changed passing test ends its refusal with restore it and add a new test", () => {
    const sources = { [PATH]: file([call(ROUNDS, "expect(Math.round(1.4)).toBeLessThan(2);"), call(KEEPS, "expect(Math.round(2)).toBe(2);")]) };
    const results = [result(PATH, [[ROUNDS, "passed"], [KEEPS, "passed"]])];
    const edits = roundTestEdits({ head: HEAD, sources, results, criteria: ["REQ-010/S-1/AC-1"] });
    expect(edits.problems.map((problem: Found) => problem.code)).toEqual(["ROUND_TEST_CHANGED"]);
    expect(ending(edits.problems[0]?.message ?? "", RESTORE_TEST)).toBe(RESTORE_TEST);
  });

  it("REQ-041/S-5/AC-2 (c) a removed file ends its refusal with restore the file and add new tests in a new file", () => {
    const edits = roundTestEdits({ head: HEAD, sources: {}, results: [], criteria: ["REQ-010/S-1/AC-1"] });
    expect(edits.problems.map((problem: Found) => problem.code)).toEqual(["ROUND_TEST_REMOVED"]);
    expect(ending(edits.problems[0]?.message ?? "", RESTORE_FILE)).toBe(RESTORE_FILE);
  });
});

describe("REQ-046/S-3 roundTestEdits: a broken test that failed before the round may be repaired", () => {
  const PATH = "packages/kernel/test/unit/math.test.ts";
  const DOUBLES = "REQ-010/S-1/AC-1 doubles";
  const HALVES = "REQ-010/S-1/AC-2 halves";
  const HEAD = { [PATH]: file([call(DOUBLES, "expect(2 * 2).toBe(5);"), call(HALVES, "expect(4 / 2).toBe(3);")]) };
  const SOURCES = { [PATH]: file([call(DOUBLES, "expect(2 * 2).toBe(4);"), call(HALVES, "expect(4 / 2).toBe(2);")]) };
  const RESULTS = [result(PATH, [[DOUBLES, "passed"], [HALVES, "passed"]])];
  const CRITERIA = ["REQ-010/S-1/AC-1"];
  const BASELINE = [{ file: PATH, title: DOUBLES }];
  const PROOFS = [{ criterion: "REQ-010/S-1/AC-1", command: `pnpm vitest run ${PATH} -t doubles` }];

  function refused(edits: { problems: readonly Found[] }): string[][] {
    return edits.problems.map((problem: Found) => [problem.code, problem.path ?? "", [DOUBLES, HALVES].find((title) => problem.message.includes(title)) ?? ""]);
  }

  it("REQ-046/S-3/AC-1 accepts a repaired test that failed before the round only when a proof of its criterion names its file", () => {
    const base = { head: HEAD, sources: SOURCES, results: RESULTS, criteria: CRITERIA };
    const a = roundTestEdits({ ...base, baselineFailing: BASELINE, proofs: PROOFS });
    expect(a.changed).toEqual([{ file: PATH, title: DOUBLES }]);
    expect(refused(a)).toEqual([["ROUND_TEST_CHANGED", PATH, HALVES]]);
    const both = [
      ["ROUND_TEST_CHANGED", PATH, DOUBLES],
      ["ROUND_TEST_CHANGED", PATH, HALVES],
    ];
    const b = roundTestEdits({ ...base, baselineFailing: [], proofs: PROOFS });
    expect(refused(b)).toEqual(both);
    expect(b.changed).toEqual([]);
    const c = roundTestEdits({ ...base, baselineFailing: BASELINE, proofs: [{ criterion: "REQ-010/S-1/AC-1", command: "exit 0" }] });
    expect(refused(c)).toEqual(both);
    expect(c.changed).toEqual([]);
    const d = roundTestEdits({ ...base, baselineFailing: BASELINE, proofs: [{ criterion: "REQ-010/S-1/AC-2", command: `pnpm vitest run ${PATH}` }] });
    expect(refused(d)).toEqual(both);
    expect(d.changed).toEqual([]);
  });
});

describe("REQ-046/S-3 roundTestEdits: a passing test that shares its title with a baseline failure is not a repair", () => {
  const PATH = "packages/kernel/test/unit/math.test.ts";
  const DOUBLES = "REQ-010/S-1/AC-1 doubles";

  function described(second: string): string {
    return file([
      `describe("broken", () => { ${call(DOUBLES, "expect(2 * 2).toBe(5);")}; })`,
      `describe("correct", () => { ${call(DOUBLES, second)}; })`,
    ], 'import { describe, expect, it } from "vitest";\n');
  }

  it("REQ-046/S-3/AC-1 refuses a weakened passing test when only another test of its file with the same title failed before the round", () => {
    const edits = roundTestEdits({
      head: { [PATH]: described("expect(2 * 2).toBe(4);") },
      sources: { [PATH]: described("expect(true).toBe(true);") },
      results: [result(PATH, [[DOUBLES, "failed"], [DOUBLES, "passed"]])],
      criteria: ["REQ-010/S-1/AC-1"],
      baselineFailing: [{ file: PATH, title: DOUBLES }],
      proofs: [{ criterion: "REQ-010/S-1/AC-1", command: `pnpm vitest run ${PATH}` }],
    });
    expect(edits.changed).toEqual([]);
    expect(edits.problems.map((problem: Found) => [problem.code, problem.path])).toEqual([["ROUND_TEST_CHANGED", PATH]]);
    expect(edits.problems[0]?.message).toContain(DOUBLES);
  });
});
