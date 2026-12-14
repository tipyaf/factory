import { describe, expect, it } from "vitest";
import { testSegments, testTitles } from "../../../src/check/coverage.ts";

interface Segment {
  readonly title: string;
  readonly text: string;
}

const FIRST = 'it("REQ-010/S-1/AC-1 first", () => {\n    expect(one()).toBe(1);\n  })';
const TEMPLATE = "it(`works ${n}`, () => {\n    expect(n).toBe(n);\n  })";
const SECOND = 'it("REQ-010/S-1/AC-2 second", () => {\n    expect(label()).toBe("a ) b"); // )\n    expect(two()).toBe(2);\n  })';
const SECOND_CHANGED = 'it("REQ-010/S-1/AC-2 second", () => {\n    expect(label()).toBe("a ) c"); // )\n    expect(two()).toBe(2);\n  })';
const THIRD = 'it("REQ-010/S-1/AC-3 third", () => {\n    expect(three()).toBe(3);\n  })';
const FOURTH = 'it("REQ-010/S-1/AC-4 fourth", () => {\n    expect(four()).toBe(4);\n  })';

function source(calls: readonly string[]): string {
  return ['describe("group", () => {', ...calls.map((call) => `  ${call};`), "});", ""].join("\n");
}

const ORIGINAL = source([FIRST, TEMPLATE, SECOND, THIRD]);
const APPENDED = source([FIRST, TEMPLATE, SECOND, THIRD, FOURTH]);
const CHANGED = source([FIRST, TEMPLATE, SECOND_CHANGED, THIRD]);

function segments(text: string): Segment[] {
  const found: Segment[] = testSegments(text);
  return found;
}

describe("testSegments", () => {
  it("REQ-029/S-1/AC-2 returns each listed call from its first character to its own closing parenthesis, in source order", () => {
    expect(segments(ORIGINAL)).toEqual([
      { title: "REQ-010/S-1/AC-1 first", text: FIRST },
      { title: "REQ-010/S-1/AC-2 second", text: SECOND },
      { title: "REQ-010/S-1/AC-3 third", text: THIRD },
    ]);
    expect(testTitles(ORIGINAL)).toEqual(segments(ORIGINAL).map((segment: Segment) => segment.title));
  });

  it("REQ-029/S-1/AC-2 keeps the text of the earlier calls when a call is appended", () => {
    expect(segments(APPENDED)).toEqual([...segments(ORIGINAL), { title: "REQ-010/S-1/AC-4 fourth", text: FOURTH }]);
    expect(testTitles(APPENDED)).toEqual(segments(APPENDED).map((segment: Segment) => segment.title));
  });

  it("REQ-029/S-1/AC-2 changes only the text of the call whose body changed after a parenthesis in a string", () => {
    const before = segments(ORIGINAL);
    const after = segments(CHANGED);
    expect(after.map((segment: Segment) => segment.title)).toEqual(before.map((segment: Segment) => segment.title));
    expect(after[0]?.text).toBe(before[0]?.text);
    expect(after[1]?.text).toBe(SECOND_CHANGED);
    expect(after[2]?.text).toBe(before[2]?.text);
    expect(testTitles(CHANGED)).toEqual(after.map((segment: Segment) => segment.title));
  });
});
