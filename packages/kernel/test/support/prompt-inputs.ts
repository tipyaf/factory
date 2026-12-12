import type { DisputePromptInput, FixRedPromptInput, RedPromptInput } from "../../src/story/prompts.ts";

/** Inputs of the test author's prompts with every optional part set; their prompts on `main` at `f26fb27` are in `test/fixtures/prompts/` (REQ-021/S-1). */

const STORY_TEXT = "\n---\nformat: 1\nid: S-1\nrequest: REQ-010\n---\n## Behaviour\nDouble and half a number.\n\n## Acceptance criteria\n\n### AC-1 — Doubles\nGiven 2, then 4.\n\n### AC-2 — Halves\nGiven 4, then 2.\n  \n";
const RULES = [
  { id: "TST-001", text: "\nEach test title starts with the full AC ID.\n" },
  { id: "CODE-004", text: "Decisions live in pure functions.\n\nI/O stays thin." },
];
const RUNNERS = [
  { name: "unit", command: "pnpm vitest run {files}" },
  { name: "integration", command: "pnpm vitest run -c vitest.integration.config.ts {files}" },
];
const PROBLEMS = [
  { code: "RED_AC_UNCOVERED", message: "REQ-010/S-1/AC-2 is named by no test title", line: 1 },
  { code: "RED_NOT_FAILING", message: "t/unit/double.test.ts: \"REQ-010/S-1/AC-1 doubles\" passes before any code is written", line: 1 },
];
const QUESTION_PROBLEMS = [{ code: "QUESTION_FIELD", message: "question is missing", line: 2 }];
const ANSWERS = [
  { id: "Q-1", question: "  Does half round down?\n", text: "Yes, toward zero.\n" },
  { id: "Q-2", question: "Is 0 a valid input?", text: "  It is.  " },
];

export const RED_CODE_INPUT: Omit<RedPromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_TEXT,
  rules: RULES,
  testDir: "packages/demo/test",
  helpers: ["packages/demo/test/support/numbers.ts", "packages/demo/test/fixtures/four.json"],
  problems: PROBLEMS,
  component: "packages/demo",
  runners: RUNNERS,
  budget: 3,
  questionProblems: QUESTION_PROBLEMS,
  answers: ANSWERS,
  kind: "code",
};

export const RED_TESTS_INPUT: Omit<RedPromptInput, "templates"> = {
  ...RED_CODE_INPUT,
  kind: "tests",
  writableFiles: ["packages/demo/scripts/check.sh", "packages/demo/README.md"],
};

export const DISPUTE_INPUT: Omit<DisputePromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_TEXT,
  rules: RULES,
  testDir: "packages/demo/test",
  n: 2,
  dispute: {
    test: "packages/demo/test/unit/half.test.ts",
    title: "REQ-010/S-1/AC-2 halves",
    criterion: "REQ-010/S-1/AC-2",
    claim: "The test expects 2.5 for 5, the AC says nothing about odd numbers.",
    evidence: "AC-2 reads: Given 4, then 2.",
  },
  problems: [{ code: "RULING_VERDICT", message: "verdict must be accepted or rejected", line: 2 }],
  component: "packages/demo",
  runners: RUNNERS,
};

export const FIX_RED_INPUT: Omit<FixRedPromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_TEXT,
  rules: RULES,
  findings: [
    {
      title: "Half of an odd number is wrong",
      severity: "high",
      criterion: "REQ-010/S-1/AC-2",
      proof: { command: "node half-odd-proof.js", output: "expected 2\nreceived 2.5\n\n" },
      class: "fix",
    },
    {
      title: "A mutant of double survives",
      severity: "medium",
      proof: { command: "pnpm stryker run", output: "Survived: return a * 3" },
      class: "fix",
    },
  ],
  testDir: "packages/demo/test",
  problems: PROBLEMS,
  component: "packages/demo",
  runners: RUNNERS,
};
