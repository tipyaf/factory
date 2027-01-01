import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { withoutCodes } from "../../support/prompt-quotes.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { greenPrompt, problemLines, readProfileChecks, ruleCommand, type GreenPromptInput } from "../../../src/story/green.ts";
import type { ClassifiedFinding } from "../../../src/story/review.ts";

const INPUT: GreenPromptInput = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: "\nStory text.\n",
  rules: [],
  srcDir: "p/src",
  testDir: "p/test",
  predictedFiles: ["p/src/math.ts"],
  failingTests: "Cannot find module\n",
  failures: [],
};

const FINDING: ClassifiedFinding = {
  title: "Sorts wrong",
  severity: "high",
  criterion: "REQ-010/S-1/AC-1",
  proof: { command: "node sort-proof.js", output: "expected [1, 2], got [2, 1]" },
  class: "fix",
};

/** True when `expected` appears in `lines` as consecutive lines. */
function hasLines(text: string, expected: readonly string[]): boolean {
  const lines = text.split("\n");
  return lines.some((_, start) => expected.every((line, offset) => lines[start + offset] === line));
}

describe("REQ-018/S-1 the developer's helpers and prompt sections", () => {
  it("REQ-018/S-1/AC-1 reads only the rules with a text id and check and the text patterns", () => {
    const data = {
      rules: [{ id: "CODE-001", check: "pnpm exec eslint {changed}" }, { id: "CODE-002" }, { check: "tsc" }, "CODE-003", null],
      forbidden_patterns: ["console.log(", 3, null],
    };
    expect(readProfileChecks(data)).toEqual({
      rules: [{ id: "CODE-001", check: "pnpm exec eslint {changed}" }],
      forbidden: ["console.log("],
      testChecks: [],
      requestChecks: [],
      install: undefined,
    });
  });

  it("REQ-018/S-1/AC-1 data that is not a profile object gives no rule and no pattern", () => {
    for (const data of [null, "rules", [{ id: "CODE-001", check: "tsc" }], { other: 1 }]) {
      expect(readProfileChecks(data)).toEqual({ rules: [], forbidden: [], testChecks: [], requestChecks: [], install: undefined });
    }
  });

  it("REQ-018/S-1/AC-2 replaces each {changed} with the changed files", () => {
    expect(ruleCommand("eslint {changed} && tsc {changed}", ["a.ts", "b.ts"])).toBe("eslint a.ts b.ts && tsc a.ts b.ts");
    // The command goes to a shell: each name reaches the tool as one argument, runs nothing and is never read as an option.
    const names = ["two words.ts", "it's \"$(touch RAN)\" `touch RAN`.ts", "x; touch RAN; true #.ts", "-c.ts", "line\nbreak.ts", "clé.ts", "*.ts", "@a/b_c+1.ts"];
    const command = ruleCommand(`"${process.execPath}" -p "JSON.stringify(process.argv.slice(1))" -- {changed}`, names);
    const read: unknown = JSON.parse(execFileSync("sh", ["-c", command], { encoding: "utf8" }));
    expect(read).toEqual(names.map((name) => (name === "-c.ts" ? "./-c.ts" : name)));
  });

  it("REQ-018/S-1/AC-3 prints one line per problem with its place", () => {
    const text = problemLines([
      { code: "RED_LINT", message: "one", path: "p/a.ts", line: 3 },
      { code: "RED_LOAD_ERROR", message: "two", path: "p/b.ts" },
      { code: "GREEN_CHECK_FAILED", message: "three" },
    ]);
    expect(text).toBe("p/a.ts:3 RED_LINT one\np/b.ts RED_LOAD_ERROR two\nGREEN_CHECK_FAILED three");
  });

  it("REQ-018/S-1/AC-4 the ruling section has its exact lines and a trimmed reason", () => {
    const prompt = withoutCodes(greenPrompt({ ...INPUT, ruling: { n: 2, verdict: "rejected", reason: "  The test is right.\n" } }));
    expect(hasLines(prompt, ["", "## Ruling on your dispute", "", "Dispute 2 was rejected.", "", "--- BEGIN ruling ---", "The test is right.", "--- END ruling ---"])).toBe(true);
  });

  it("REQ-018/S-1/AC-5 the findings section follows the predicted files when there is a finding", () => {
    const prompt = greenPrompt({ ...INPUT, findings: [FINDING] });
    expect(hasLines(prompt, ["- p/src/math.ts", "", "## Review findings to fix", "", "### Finding 1", ""])).toBe(true);
  });

  it("REQ-018/S-1/AC-5 no findings section without a finding", () => {
    const prompt = greenPrompt({ ...INPUT, findings: [] });
    expect(prompt).not.toContain("Review findings");
  });
});

describe("REQ-020/S-2 the profile's test checks", () => {
  it("REQ-020/S-2/AC-1 reads only the test checks with a text id and check, in profile order", () => {
    const data = { test_checks: [{ id: "TST-003", check: "node c.js" }, { id: 7, check: "x" }, "x", { id: "TST-004", check: "node d.js" }] };
    expect(readProfileChecks(data).testChecks).toEqual([
      { id: "TST-003", check: "node c.js" },
      { id: "TST-004", check: "node d.js" },
    ]);
  });

  it("REQ-020/S-2/AC-1 a profile without test_checks gives no test check", () => {
    expect(readProfileChecks({ rules: [{ id: "CODE-001", check: "tsc" }] }).testChecks).toEqual([]);
  });
});
