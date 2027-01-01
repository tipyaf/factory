import { describe, expect, it } from "vitest";
import { reachDispute, type ReachDisputeInput } from "../../../src/story/dispute.ts";
import { failureText, locateFailures, namesWritable, reach } from "../../../src/story/reach.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const ROOT = "/w";
const TEST_DIR = "packages/kernel/test";
const STORY_TEST = "packages/kernel/test/unit/a.test.ts";
const SOURCE = "packages/kernel/src/b.ts";
const WRITABLE = ["packages/kernel/src/**"];

interface Place {
  readonly file: string;
  readonly line: number;
}

function decide(failures: readonly { readonly name: string; readonly places: readonly Place[] }[]): unknown {
  return reach({ failures, writable: WRITABLE, testDir: TEST_DIR, storyTests: [STORY_TEST] });
}

describe("REQ-015/S-5 the places a check output names", () => {
  it("REQ-015/S-5/AC-1 compiler, ESLint and file:line places, in order, relative to the root", () => {
    const output = [
      "> demo@ typecheck /w",
      `${STORY_TEST}(12,5): error TS7006: Parameter 'value' implicitly has an 'any' type.`,
      "",
      `/w/${SOURCE}`,
      "  3:1  error  Unexpected any  @typescript-eslint/no-explicit-any",
      "",
      "✖ 1 problem (1 error, 0 warnings)",
      "scripts/check.ts:7: bad",
    ].join("\n");
    expect(locateFailures(output, ROOT)).toEqual([
      { file: STORY_TEST, line: 12 },
      { file: SOURCE, line: 3 },
      { file: "scripts/check.ts", line: 7 },
    ]);
  });

  it("REQ-015/S-5/AC-1 names no place for lines without a file, once per place, and keeps absolute paths outside the root", () => {
    const output = [
      "Error: the check failed",
      " ELIFECYCLE  Command failed with exit code 2.",
      "note: 12 things went wrong",
      `${SOURCE}:4: first`,
      `${SOURCE}:4: again`,
      "/elsewhere/x.ts:9:2 broken",
    ].join("\n");
    expect(locateFailures(output, ROOT)).toEqual([
      { file: SOURCE, line: 4 },
      { file: "/elsewhere/x.ts", line: 9 },
    ]);
    expect(locateFailures("all is well\n", ROOT)).toEqual([]);
  });
});

describe("REQ-064/S-2 whether a check output names a place the developer may write", () => {
  it("REQ-064/S-2/AC-2 an error in the product code counts, one in a test or a warning does not", () => {
    const eslint = (file: string, ...lines: readonly string[]): string => ["", `/w/${file}`, ...lines, "", "1 problem"].join("\n");
    const error = "  3:1  error  Unsafe return  @typescript-eslint/no-unsafe-return";
    const warning = "  2:1  warning  Unexpected console statement  no-console";
    const typeError = `${SOURCE}(3,12): error TS2304: Cannot find name 'Missing'.`;
    const names = (...outputs: readonly string[]): boolean => namesWritable(outputs, ROOT, WRITABLE);

    expect(names(eslint(STORY_TEST, error), typeError)).toBe(true);
    expect(names(eslint(SOURCE, error))).toBe(true);
    expect(names(eslint(SOURCE, warning, error))).toBe(true);

    expect(names(eslint(STORY_TEST, error))).toBe(false);
    expect(names(`${eslint(SOURCE, warning)}\n${eslint(STORY_TEST, warning, error)}`)).toBe(false);
    expect(names()).toBe(false);
  });

  it("REQ-064 an error and a warning on the same line are an error, in either order", () => {
    const error = "  3:1  error  Unsafe return  no-unsafe-return";
    const warning = "  3:5  warning  Unexpected console statement  no-console";
    for (const lines of [[error, warning], [warning, error]]) {
      expect(namesWritable([["", `/w/${SOURCE}`, ...lines, ""].join("\n")], ROOT, WRITABLE), lines.join("\n")).toBe(true);
    }
  });
});

describe("REQ-064/S-2 the places a workspace run prints", () => {
  const MATH = "packages/kernel/src/math.ts";
  /** What pnpm 10.32.1 prints for `pnpm typecheck`, a script that runs `pnpm -r typecheck`, with several packages. */
  const several = (...lines: readonly string[]): string =>
    [
      "",
      "> demo@ typecheck /w",
      "> pnpm -r typecheck",
      "",
      "Scope: 2 of 3 workspace projects",
      "packages/core typecheck$ tsc -p tsconfig.json",
      "packages/kernel typecheck$ tsc -p tsconfig.json",
      ...lines,
      "packages/kernel typecheck: Failed",
      "/w/packages/kernel:",
      "\u2009ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL\u2009 @demo/kernel@ typecheck: `tsc -p tsconfig.json`",
      "Exit status 1",
      "\u2009ELIFECYCLE\u2009 Command failed with exit code 1.",
      "",
    ].join("\n");
  /** The same with one package, or one at a time: its lines come as they are, below a line that ends with its folder. */
  const one = (folder: string, ...lines: readonly string[]): string =>
    ["", "> demo@ typecheck /w", "> pnpm -r typecheck", "", "", `> @demo/x@1.0.0 typecheck /w/${folder}`, "> tsc -p tsconfig.json", "", ...lines].join("\n");
  const MISSING = "error TS2304: Cannot find name 'Missing'.";
  const names = (output: string): boolean => namesWritable([output], ROOT, WRITABLE);
  const next = (output: string): unknown => decide([{ name: "rule CODE-001", places: locateFailures(output, ROOT) }]);

  it("REQ-064/S-2/AC-2 are in the folder of the package that printed them, so a fault of the product code goes to the developer", () => {
    const outputs = [
      several(`packages/kernel typecheck: src/math.ts(2,36): ${MISSING}`),
      several(`packages/core typecheck: ../kernel/src/math.ts(2,36): ${MISSING}`),
      several(`packages/kernel typecheck: ${MATH}(2,36): ${MISSING}`),
      one("packages/kernel", `src/math.ts(2,36): ${MISSING}`),
      one("packages/core", `../kernel/src/math.ts(2,36): ${MISSING}`),
      one("packages/kernel", "", `${MATH}(2,36): ${MISSING}`),
    ];
    for (const output of outputs) {
      expect(locateFailures(output, ROOT), output).toEqual([{ file: MATH, line: 2 }]);
      expect(names(output), output).toBe(true);
      expect(next(output), output).toBe("continue");
    }
  });

  it("REQ-064/S-2/AC-2 are not the developer's in a package that is not the component, or in a test", () => {
    for (const output of [several(`packages/core typecheck: src/math.ts(2,36): ${MISSING}`), one("packages/core", `src/math.ts(2,36): ${MISSING}`)]) {
      expect(locateFailures(output, ROOT), output).toEqual([{ file: "packages/core/src/math.ts", line: 2 }]);
      expect(names(output), output).toBe(false);
      expect(next(output), output).toBe("defect");
    }
    const inTest = several(`packages/kernel typecheck: test/unit/a.test.ts(12,5): ${MISSING}`);
    expect(names(inTest)).toBe(false);
    expect(next(inTest)).toBe("dispute");
    expect(failureText(inTest, ROOT, { file: STORY_TEST, line: 12 })).toBe(`test/unit/a.test.ts(12,5): ${MISSING}`);
  });

  it("REQ-064/S-2/AC-2 are read for each package when the linter's lines of two packages are mixed", () => {
    const mixed = several(
      "packages/core typecheck: ",
      "packages/kernel typecheck: /w/packages/kernel/test/unit/a.test.ts",
      "packages/core typecheck: /w/packages/core/src/c.ts",
      "packages/kernel typecheck:   3:1  error  Unsafe return  no-unsafe-return",
      "packages/core typecheck:   7:1  error  Unsafe return  no-unsafe-return",
      "packages/kernel typecheck: ",
      `packages/kernel typecheck: /w/${SOURCE}`,
      "packages/kernel typecheck:   4:1  warning  Unexpected console statement  no-console",
    );
    const places = locateFailures(mixed, ROOT);
    expect(places).toHaveLength(3);
    expect(places).toEqual(expect.arrayContaining([{ file: STORY_TEST, line: 3 }, { file: "packages/core/src/c.ts", line: 7 }, { file: SOURCE, line: 4 }]));
    expect(names(mixed)).toBe(false);
    expect(failureText(mixed, ROOT, { file: STORY_TEST, line: 3 })).toBe("3:1  error  Unsafe return  no-unsafe-return");
  });

  it("REQ-064/S-2/AC-2 need a package that the run announced, and a later script of the root is at the root again", () => {
    const sentence = `see note: src/math.ts(2,36): ${MISSING}`;
    expect(locateFailures(sentence, ROOT)).toEqual([{ file: "see note: src/math.ts", line: 2 }]);
    const price = `${SOURCE}:9: costs 5$ too much`;
    expect(locateFailures(price, ROOT)).toEqual([{ file: SOURCE, line: 9 }]);
    const later = [one("packages/kernel"), "> demo@ lint /w", "> node lint.js", "", "scripts/a.ts:3: bad"].join("\n");
    expect(locateFailures(later, ROOT)).toEqual([{ file: "scripts/a.ts", line: 3 }]);
    expect(locateFailures(["> other@ lint /elsewhere", "", "src/a.ts:3: bad"].join("\n"), ROOT)).toEqual([{ file: "src/a.ts", line: 3 }]);
  });
});

describe("REQ-015/S-5 deciding from the places of the failed checks", () => {
  it("REQ-015/S-5/AC-2 dispute, continue, defect and continue", () => {
    const runs = [
      [{ name: "rule CODE-001", places: [{ file: STORY_TEST, line: 12 }] }],
      [{ name: "rule CODE-001", places: [{ file: STORY_TEST, line: 12 }, { file: SOURCE, line: 3 }] }],
      [{ name: "rule CODE-001", places: [{ file: "package.json", line: 1 }] }],
      [{ name: "story tests", places: [{ file: STORY_TEST, line: 12 }] }],
    ];
    expect(runs.map((failures) => decide(failures))).toEqual(["dispute", "continue", "defect", "continue"]);
  });

  it("REQ-015/S-5/AC-2 continues when no check failed, a rule names no place, or a check that is not a rule fails too", () => {
    expect(decide([])).toBe("continue");
    expect(decide([{ name: "rule CODE-001", places: [] }])).toBe("continue");
    expect(decide([{ name: "rule CODE-001", places: [{ file: "package.json", line: 1 }] }, { name: "forbidden patterns", places: [] }])).toBe("continue");
    expect(decide([{ name: "rule CODE-001", places: [{ file: STORY_TEST, line: 12 }] }, { name: "impacted tests", places: [{ file: STORY_TEST, line: 12 }] }])).toBe(
      "continue",
    );
  });

  it("REQ-015/S-5/AC-2 a defect when an out-of-reach place is a test file that is not one of the story's", () => {
    expect(decide([{ name: "rule CODE-001", places: [{ file: STORY_TEST, line: 12 }, { file: "packages/kernel/test/unit/other.test.ts", line: 2 }] }])).toBe("defect");
  });
});

describe("REQ-015/S-5 review findings", () => {
  it("REQ-015/S-5/AC-2 a timestamp is no place, so a failure that names no file goes on", () => {
    const places = locateFailures("12:30:01 build failed\nError: the check failed\n", ROOT);
    expect(places).toEqual([]);
    expect(decide([{ name: "rule CODE-001", places }])).toBe("continue");
  });

  it("REQ-015/S-5/AC-3 no dispute for a line that lies in no test, such as a helper after or between tests", () => {
    const source = [
      'import { expect, it } from "vitest";',
      'it("REQ-010/S-1/AC-1 doubles", () => {',
      "  expect(twice(2)).toBe(4);",
      "});",
      "function twice(value) { return value * 2; }",
      'it("REQ-010/S-1/AC-2 halves", () => {',
      "  expect(twice(1) / 2).toBe(1);",
      "});",
      "function unused(value) { return value; }",
      "",
    ].join("\n");
    const open = (line: number): unknown =>
      reachDispute({
        target: "REQ-010/S-1",
        name: "rule CODE-001",
        places: [{ file: "t.test.ts", line }],
        sources: { "t.test.ts": source },
        evidence: {},
        records: [],
        max: 2,
      });
    const inside = open(7) as { criterion?: string } | undefined;
    expect(inside?.criterion).toBe("REQ-010/S-1/AC-2");
    expect(open(5)).toBeUndefined();
    expect(open(9)).toBeUndefined();
  });
});

describe("REQ-064/S-2 the dispute of a support file that a check refuses", () => {
  const TARGET = "REQ-010/S-1";
  const SUPPORT = "packages/kernel/test/support/reader.ts";
  const SENTENCE = ` The fault is in ${SUPPORT}, a support file that this story's red wrote.`;
  const TEXT = [
    'import { expect, it } from "vitest";',
    'it("the reader reads", () => {});',
    'it("REQ-010/S-1/AC-1 doubles", () => {',
    "  expect(double(2)).toBe(4);",
    "});",
    'it("REQ-010/S-1/AC-2 halves", () => {',
    "  expect(half(4)).toBe(2);",
    "});",
    "",
  ].join("\n");

  function step(fields: Partial<StepRecord> & Pick<StepRecord, "step">): StepRecord {
    return { at: "2026-12-09T08:00:00.000Z", level: "L1", target: TARGET, ...fields };
  }

  function input(file: string, overrides: Partial<ReachDisputeInput> = {}): ReachDisputeInput {
    return {
      target: TARGET,
      name: "rule CODE-009",
      places: [{ file, line: 7 }],
      sources: { [STORY_TEST]: TEXT },
      evidence: { [`${file}:7`]: `${file}:7: refused` },
      records: [],
      max: 2,
      ...overrides,
    };
  }

  it("REQ-064/S-2/AC-1 names the first AC title of the test that uses it, and opens nothing without one, after a rejection or at the limit", () => {
    const held = { ...input(SUPPORT), supportOf: { [SUPPORT]: STORY_TEST } };
    const dispute = reachDispute(held);
    expect(dispute).toMatchObject({ test: STORY_TEST, title: "REQ-010/S-1/AC-1 doubles", criterion: "REQ-010/S-1/AC-1" });
    expect(dispute?.evidence).toContain(`${SUPPORT}:7`);
    expect(dispute?.claim).toContain("Opened by the factory");
    expect(dispute?.claim.endsWith(SENTENCE), dispute?.claim).toBe(true);

    const warned = reachDispute({ ...held, sourceWarnings: [{ file: "packages/kernel/src/math.ts", line: 3, rule: "demo/rule", message: "Unexpected any.", severity: "warning" }] });
    expect(warned?.claim).toContain("the test is right (packages/kernel/src/math.ts:3 demo/rule: Unexpected any.).");

    const opened = step({ step: "dispute", n: 1 });
    const other = { ...input(SUPPORT), supportOf: { "packages/kernel/test/support/other.ts": STORY_TEST } };
    expect(reachDispute(other)).toBeUndefined();
    expect(reachDispute({ ...held, sources: { [STORY_TEST]: 'it("doubles", () => {});\n' } })).toBeUndefined();
    expect(reachDispute({ ...held, records: [opened, step({ step: "ruling", n: 1, verdict: "rejected", reason: "fine" })] })).toBeUndefined();
    expect(reachDispute({ ...held, records: [opened, step({ step: "dispute", n: 2 })] })).toBeUndefined();

    const inTest = reachDispute({ ...held, ...input(STORY_TEST) });
    expect(inTest?.title).toBe("REQ-010/S-1/AC-2 halves");
    expect(inTest).toEqual(reachDispute(input(STORY_TEST)));
    expect(inTest?.claim).not.toContain("The fault is in");
  });
});
