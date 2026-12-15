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

const PLAIN = 'it("REQ-010/S-1/AC-1 plain", () => { expect(1).toBe(1); })';
const EACH = 'it.each([[1, 2], [3, 4]])("REQ-010/S-1/AC-2 halves %i", (a, b) => { expect(a).toBeLessThan(b); })';
const TAGGED = 'test.each`\n  a | b\n  ${1} | ${2}\n`("REQ-010/S-1/AC-3 adds $a", ({ a }) => { expect(a).toBe(1); })';
const DESCRIBE_EACH = 'describe.each([1])("group %i", () => {})';
const MEMBER_EACH = 'foo.it.each([1])("REQ-010/S-1/AC-4 not a test", () => {})';
const PARAMETERISED = [PLAIN, EACH, TAGGED, DESCRIBE_EACH, MEMBER_EACH].map((call) => `${call};\n`).join("");

describe("REQ-041/S-4 testSegments and testTitles of it.each and test.each", () => {
  it("REQ-041/S-4/AC-1 lists the title calls of it.each and test.each, not describe.each nor a member it.each", () => {
    expect(testTitles(PARAMETERISED)).toEqual(["REQ-010/S-1/AC-1 plain", "REQ-010/S-1/AC-2 halves %i", "REQ-010/S-1/AC-3 adds $a"]);
    const found = segments(PARAMETERISED);
    expect(found.map((segment: Segment) => segment.title)).toEqual(testTitles(PARAMETERISED));
    const halves = found.find((segment: Segment) => segment.title === "REQ-010/S-1/AC-2 halves %i")?.text ?? "";
    expect(halves.startsWith("it.each(")).toBe(true);
    expect(halves.endsWith("toBeLessThan(b); })")).toBe(true);
    const adds = found.find((segment: Segment) => segment.title === "REQ-010/S-1/AC-3 adds $a")?.text ?? "";
    expect(adds.startsWith("test.each")).toBe(true);
    expect(adds.endsWith("toBe(1); })")).toBe(true);
    expect(found).toEqual([
      { title: "REQ-010/S-1/AC-1 plain", text: PLAIN },
      { title: "REQ-010/S-1/AC-2 halves %i", text: EACH },
      { title: "REQ-010/S-1/AC-3 adds $a", text: TAGGED },
    ]);
  });

  it("REQ-041/S-4/AC-1 skips blanks, new lines, strings, comments and regex literals of the table up to the title call", () => {
    const spaced = 'it.each(\n  [[")", /\\)/], // ) "\n   [`(`, "b"]] /* ) */\n)\n  (`REQ-010/S-1/AC-2 spaced %s`, (x) => { expect(x).toBeTruthy(); })';
    const source = `${spaced};\n`;
    expect(testTitles(source)).toEqual(["REQ-010/S-1/AC-2 spaced %s"]);
    expect(segments(source)).toEqual([{ title: "REQ-010/S-1/AC-2 spaced %s", text: spaced }]);
  });

  it("REQ-041/S-4/AC-1 does not list an it.each or test.each that follows a letter, a digit, $, _ or a dot", () => {
    const shown = 'test.each([1])("REQ-010/S-1/AC-2 shown %i", () => {})';
    const hidden = ["xit", "a1test", "$it", "_test", "x.it", "x.test"].map((name) => `${name}.each([1])("REQ-010/S-1/AC-1 hidden %i", () => {});\n`);
    const source = [...hidden, `${shown};\n`].join("");
    expect(testTitles(source)).toEqual(["REQ-010/S-1/AC-2 shown %i"]);
    expect(segments(source)).toEqual([{ title: "REQ-010/S-1/AC-2 shown %i", text: shown }]);
  });
});
