import { describe, expect, it } from "vitest";
import { reachDispute } from "../../../src/story/dispute.ts";
import { locateFailures, reach } from "../../../src/story/reach.ts";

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
