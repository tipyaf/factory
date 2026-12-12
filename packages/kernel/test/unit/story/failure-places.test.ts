import { describe, expect, it } from "vitest";
import { locateFailures, reach } from "../../../src/story/reach.ts";

describe("REQ-019/S-5 failure places are read from ESLint and compiler output", () => {
  it("REQ-019/S-5/AC-1 reads places from each kind of line, and from nothing else", () => {
    const output = [
      "/w/src/a.ts(3,12): error TS2322: x",
      "/w/src/b.ts   ",
      "  12:15  error  msg  rule",
      "  4:1  warning  w  rule",
      "",
      "  7:1  error  orphan  rule",
      "    at f (src/c.ts:9:2)",
      "    indented",
      "  8:1  error  after indented  rule",
      "src/d.ts:21: failed",
      "Summary text",
      "/w/src/f.ts(1,1): error TS1: y",
      "  5:1  error  m  r",
      "/w/my dir/e.ts",
      "  2:2  error  m  r",
      "not a message  3:5  error here",
    ].join("\n");
    expect(locateFailures(output, "/w")).toEqual([
      { file: "src/a.ts", line: 3 },
      { file: "src/b.ts", line: 12 },
      { file: "src/b.ts", line: 4 },
      { file: "src/d.ts", line: 21 },
      { file: "src/f.ts", line: 1 },
      { file: "my dir/e.ts", line: 2 },
    ]);
  });

  it("REQ-019/S-5/AC-2 goes on when one place is writable, even when the first glob does not match", () => {
    const answer = reach({
      failures: [{ name: "rule CODE-001", places: [{ file: "a/x.ts", line: 1 }] }],
      writable: ["c/**", "a/**"],
      testDir: "test",
      storyTests: [],
    });
    expect(answer).toBe("continue");
  });
});
