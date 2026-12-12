import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { readLoopConfig } from "../../../src/story/config.ts";
import { checkProblems, greenPrompt, storyTestsPass, tail, type GreenPromptInput } from "../../../src/story/green.ts";

const INPUT: GreenPromptInput = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: "\nStory text.\n",
  rules: [{ id: "TST-001", text: "Name the AC.\n" }],
  srcDir: "p/src",
  testDir: "p/test",
  predictedFiles: ["p/src/math.ts"],
  failingTests: "Cannot find module\n\n",
  failures: [],
};

const HEAD = [
  "Make the failing tests of story REQ-010/S-1 pass. You may change files under p/src/; the predicted files outside it may also be changed; the tests under p/test/ are read-only.",
  "",
  "## Story (s.md)",
  "",
  "Story text.",
  "",
  "## Rules",
  "",
  "### TST-001",
  "",
  "Name the AC.",
  "",
  "## Predicted files",
  "",
];

const passed = { title: "t", status: "passed" };

describe("REQ-004/S-5 green decisions", () => {
  it("REQ-004/S-5/AC-1 the first prompt shows the failing story tests", () => {
    expect(greenPrompt(INPUT)).toBe(
      [...HEAD, "- p/src/math.ts", "", "## Failing story tests", "", "### story tests", "", "```text", "Cannot find module", "```", ""].join("\n"),
    );
    expect(greenPrompt({ ...INPUT, predictedFiles: [], rules: [] })).toContain("## Rules\n\n## Predicted files\n\n(none)\n");
  });

  it("REQ-004/S-5/AC-2 green needs every story test to pass; the defect names each failed check", () => {
    expect(storyTestsPass([{ file: "a", tests: [passed, passed] }, { file: "b", tests: [passed] }])).toBe(true);
    expect(storyTestsPass([])).toBe(false);
    expect(storyTestsPass([{ file: "a", tests: [] }])).toBe(false);
    expect(storyTestsPass([{ file: "a", tests: [passed, { title: "u", status: "failed" }] }])).toBe(false);
    expect(storyTestsPass([{ file: "a", tests: [passed] }, { file: "b", tests: [{ title: "s", status: "skipped" }] }])).toBe(false);
    expect(storyTestsPass([{ file: "a", loadError: "boom", tests: [passed] }])).toBe(false);
    const checks = [
      { name: "story tests", ok: false, output: "x" },
      { name: "pnpm lint", ok: true, output: "" },
      { name: "pnpm typecheck", ok: false, output: "y" },
    ];
    expect(checkProblems(checks)).toEqual([
      { code: "GREEN_CHECK_FAILED", message: "story tests fails", line: 1 },
      { code: "GREEN_CHECK_FAILED", message: "pnpm typecheck fails", line: 1 },
    ]);
    for (const [value, expected] of [["5", 5], ["1", 1], ["0", 3], ["-2", 3], ["2.5", 3], ["'4'", 3], ["~", 3]] as const) {
      expect(readLoopConfig(`story_loop: { max_green_runs: ${value} }`).maxGreenRuns, value).toBe(expected);
    }
  });

  it("REQ-004/S-5/AC-4 the next prompt shows every failed check, cut to its end", () => {
    const failures = [
      { name: "pnpm typecheck", ok: false, output: "error TS2322\n" },
      { name: "pnpm lint", ok: false, output: "no-unused-vars" },
    ];
    expect(greenPrompt({ ...INPUT, failures })).toBe(
      [
        ...HEAD,
        "- p/src/math.ts",
        "",
        "## The previous run failed these checks",
        "",
        "### pnpm typecheck",
        "",
        "```text",
        "error TS2322",
        "```",
        "",
        "### pnpm lint",
        "",
        "```text",
        "no-unused-vars",
        "```",
        "",
      ].join("\n"),
    );
    expect(tail("abcdef", 4)).toBe("[… 2 characters cut]\ncdef");
    expect(tail("abcd", 4)).toBe("abcd");
    const long = "a".repeat(12_000) + "END";
    expect(tail(long)).toBe(`[… 3 characters cut]\n${long.slice(3)}`);
    expect(tail(long.slice(3))).toBe(long.slice(3));
  });
});
