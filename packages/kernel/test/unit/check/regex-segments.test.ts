import { describe, expect, it } from "vitest";
import { testSegments } from "../../../src/check/coverage.ts";
import { roundTestEdits } from "../../../src/story/fix.ts";

interface Segment {
  readonly title: string;
  readonly text: string;
}

const A = 'it("REQ-010/S-1/AC-1 path", () => {\n  expect("a/b/").toMatch(/^a\\/b\\//);\n});\n';
const B = 'it("REQ-010/S-1/AC-2 halves", () => {\n  expect(half(4)).toBe(2);\n});\n';
const C = 'it("REQ-010/S-1/AC-1 class", () => {\n  expect("x)/").toMatch(/[)/\\]]+/g);\n});\n';
const D =
  'it("REQ-010/S-1/AC-1 div", () => {\n  const a = 8, b = 2, g = 1;\n  expect(a / b / g).toBe(4); // done)\n  expect((a) / 2 + [b][0] / 2).toBe(5);\n});\n';

/** A call's text up to its closing parenthesis: the call without its final `;\n`. */
function call(text: string): string {
  return text.slice(0, -";\n".length);
}

function segments(text: string): Segment[] {
  const found: Segment[] = testSegments(text);
  return found;
}

describe("REQ-040/S-2 testSegments: regex literals", () => {
  it("REQ-040/S-2/AC-1 ends a call holding a regex literal with `//` before its `)` at its own closing parenthesis", () => {
    expect(segments(A + B)).toEqual([
      { title: "REQ-010/S-1/AC-1 path", text: call(A) },
      { title: "REQ-010/S-1/AC-2 halves", text: call(B) },
    ]);
  });

  it("REQ-040/S-2/AC-1 does not close a call at a `)` inside a character class, and keeps divisions and comments as they are", () => {
    expect(segments(C + B)[0]?.text).toBe(call(C));
    expect(segments(D + B)[0]?.text).toBe(call(D));
    expect(segments(D + B)[1]?.text).toBe(call(B));
  });

  it("REQ-040/S-2/AC-1 ends an unclosed regex literal at the end of its line, even when the line ends with `\\`", () => {
    const open = 'it("REQ-010/S-1/AC-1 a", () => {\n  f(/a\\\n  );\n});\n';
    expect(segments(open + B)[0]?.text).toBe(call(open));
  });
});

describe("REQ-040/S-2 roundTestEdits: regex literals", () => {
  const PATH = "packages/kernel/test/unit/path.test.ts";

  it("REQ-040/S-2/AC-2 reads a line added after a test holding a regex literal as support, not as a changed test", () => {
    const head = { [PATH]: A + B };
    const sources = { [PATH]: A + "const extra = [1, 2];\n" + B };
    const edits = roundTestEdits({ head, sources, results: [], criteria: [] });
    expect(edits.problems).toEqual([]);
    expect(edits.changed).toEqual([]);
    expect(edits.support).toEqual([PATH]);
  });
});
