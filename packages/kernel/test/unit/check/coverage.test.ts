import { describe, expect, it } from "vitest";
import { checkCoverage, testTitles } from "../../../src/check/coverage.ts";

const STORY = "REQ-010/S-1";

describe("testTitles", () => {
  it("REQ-008/S-1/AC-1 returns the literal titles of it and test calls in order", () => {
    const source = [
      'describe("group", () => {',
      '  it("A/AC-1 one", () => {});',
      "  test('A/AC-2 two', () => {});",
      "  it(`A/AC-3 three`, () => {});",
      "  it(`A/AC-${n} four`, () => {});",
      "});",
    ].join("\n");
    expect(testTitles(source)).toEqual(["A/AC-1 one", "A/AC-2 two", "A/AC-3 three"]);
  });

  it("REQ-008/S-1/AC-1 ignores describe, interpolated and non-literal titles", () => {
    const source = [
      'describe("group", () => {',
      "  it(`A/AC-${n} four`, () => {});",
      "  it(name, () => {});",
      "});",
    ].join("\n");
    expect(testTitles(source)).toEqual([]);
  });
});

describe("checkCoverage", () => {
  it("REQ-008/S-1/AC-2 reports AC_UNTESTED for AC-1 only when only AC-10 is named", () => {
    const problems = checkCoverage({
      stories: [{ id: STORY, criteria: [`${STORY}/AC-1`, `${STORY}/AC-10`], budget: 3 }],
      titles: [{ file: "test/unit/a.test.ts", title: `${STORY}/AC-10 works` }],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("AC_UNTESTED");
    expect(problems[0]?.message).toContain(`${STORY}/AC-1`);
    expect(problems[0]?.message).not.toContain(`${STORY}/AC-10`);
  });

  it("REQ-008/S-1/AC-2 reports nothing when every AC is named", () => {
    const problems = checkCoverage({
      stories: [{ id: STORY, criteria: [`${STORY}/AC-1`, `${STORY}/AC-10`], budget: 3 }],
      titles: [
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 works` },
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-10 works` },
      ],
    });
    expect(problems).toEqual([]);
  });

  it("REQ-008/S-1/AC-3 reports TEST_UNKNOWN_AC for an AC outside the story, with its file", () => {
    const problems = checkCoverage({
      stories: [{ id: STORY, criteria: [`${STORY}/AC-1`], budget: 3 }],
      titles: [
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 works` },
        { file: "test/unit/b.test.ts", title: `${STORY}/AC-4 stray` },
        { file: "test/unit/c.test.ts", title: "REQ-010/S-9/AC-1 other story" },
      ],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("TEST_UNKNOWN_AC");
    expect(problems[0]?.file).toBe("test/unit/b.test.ts");
    expect(problems[0]?.message).toContain(`${STORY}/AC-4`);
  });

  it("REQ-008/S-1/AC-3 ignores titles naming a story that is not given", () => {
    const problems = checkCoverage({
      stories: [{ id: STORY, criteria: [`${STORY}/AC-1`], budget: 3 }],
      titles: [
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 works` },
        { file: "test/unit/c.test.ts", title: "REQ-010/S-9/AC-4 other story" },
      ],
    });
    expect(problems).toEqual([]);
  });

  it("REQ-008/S-1/AC-4 reports AC_OVER_BUDGET with the count and the budget", () => {
    const problems = checkCoverage({
      stories: [{ id: STORY, criteria: [`${STORY}/AC-1`], budget: 2 }],
      titles: [
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 one` },
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 two` },
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 three` },
      ],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("AC_OVER_BUDGET");
    expect(problems[0]?.message).toContain(`${STORY}/AC-1`);
    expect(problems[0]?.message).toContain("3");
    expect(problems[0]?.message).toContain("2");
  });

  it("REQ-008/S-1/AC-4 reports nothing when the count equals the budget", () => {
    const problems = checkCoverage({
      stories: [{ id: STORY, criteria: [`${STORY}/AC-1`], budget: 2 }],
      titles: [
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 one` },
        { file: "test/unit/a.test.ts", title: `${STORY}/AC-1 two` },
      ],
    });
    expect(problems).toEqual([]);
  });
});

describe("REQ-016/S-5 template titles", () => {
  it("REQ-016/S-5/AC-3 returns a template title that starts with a full AC ID, as written", () => {
    const source = [
      'describe("group", () => {',
      "  it(`REQ-010/S-1/AC-1 ${name} works`, () => {});",
      "  it(`A/AC-${n} four`, () => {});",
      "  it(`${prefix} REQ-010/S-1/AC-2`, () => {});",
      "});",
    ].join("\n");
    expect(testTitles(source)).toEqual(["REQ-010/S-1/AC-1 ${name} works"]);
  });

  it("REQ-016/S-5/AC-3 ignores a template whose text before the first interpolation is not a full AC ID", () => {
    const source = [
      'describe("group", () => {',
      '  test("REQ-010/S-1/AC-1 plain", () => {});',
      "  test(`REQ-010/S-1/AC-${n} partial`, () => {});",
      "  test(`REQ-010/S-1/AC-3 ${a} and ${b}`, () => {});",
      "  it(`REQ-010/S-${s}/AC-4 story`, () => {});",
      "  expect(AC_ID.test(`REQ-010/S-1/AC-5 ${suffix}`)).toBe(true);",
      "});",
    ].join("\n");
    expect(testTitles(source)).toEqual(["REQ-010/S-1/AC-1 plain", "REQ-010/S-1/AC-3 ${a} and ${b}"]);
  });

  it("REQ-016/S-5/AC-3 returns a template title whose interpolation holds a nested template, as written", () => {
    const source = [
      'describe("group", () => {',
      "  it(`REQ-010/S-1/AC-1 ${f(`x`)} works`, () => {});",
      "});",
    ].join("\n");
    expect(testTitles(source)).toEqual(["REQ-010/S-1/AC-1 ${f(`x`)} works"]);
  });
});
