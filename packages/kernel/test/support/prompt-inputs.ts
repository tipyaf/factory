import type { GreenPromptInput } from "../../src/story/green.ts";
import type { DiagnosisPromptInput, DisputePromptInput, FixRedPromptInput, RedPromptInput, ReviewPromptInput, VerdictPromptInput } from "../../src/story/prompts.ts";

/** Inputs of the agents' prompts with every optional part set; their prompts on `main` at `f26fb27` are in `test/fixtures/prompts/` (REQ-021/S-1, S-2). */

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
      detail: "5 gives 2.5.\nThe AC rounds toward zero: 2 is expected.\n",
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

const FINDINGS = FIX_RED_INPUT.findings;

/** The developer's first run. */
export const GREEN_FIRST_INPUT: Omit<GreenPromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_TEXT,
  rules: RULES,
  srcDir: "packages/demo/src",
  testDir: "packages/demo/test",
  predictedFiles: ["packages/demo/src/double.ts", "packages/demo/README.md"],
  failingTests: "FAIL packages/demo/test/unit/double.test.ts\nCannot find module '../../src/double.ts'\n\n",
  failures: [],
  component: "packages/demo",
  runners: RUNNERS,
};

/** The developer's run after failed checks, in a fix round, with answers and a ruling. */
export const GREEN_FIX_INPUT: Omit<GreenPromptInput, "templates"> = {
  ...GREEN_FIRST_INPUT,
  failures: [
    { name: "story tests", ok: false, output: "FAIL half.test.ts\nexpected 2 to be 2.5\n" },
    { name: "pnpm lint", ok: true, output: "" },
    { name: "pnpm typecheck", ok: false, output: "error TS2322: Type 'string' is not assignable to type 'number'." },
  ],
  findings: FINDINGS,
  answers: ANSWERS,
  ruling: { n: 2, verdict: "rejected", reason: "  The test follows AC-2.\n" },
  retry: {
    kind: "stuck",
    cause: "code",
    reason: "Round toward zero in half(), not in its caller.",
    diagnosis: { cause: "code", summary: "half() returns 2.5 for 5.", recommendation: "Use Math.trunc in half()." },
  },
};

const DIFF_HEAD = "diff --git a/packages/demo/src/double.ts b/packages/demo/src/double.ts\n";

export const REVIEW_INPUT: Omit<ReviewPromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_TEXT,
  rules: RULES,
  diff: DIFF_HEAD + Array.from({ length: 700 }, (_, index) => `+export const line${String(index)} = ${String(index * 2)};`).join("\n") + "\n\n",
  problems: [
    { code: "REVIEW_FINDING_PROOF", message: "finding 1 has no proof command", path: ".fx/review.yaml", line: 4 },
    { code: "REVIEW_TOO_MANY", message: "9 findings, at most 8", line: 1 },
  ],
  component: "packages/demo",
  runners: RUNNERS,
};

export const DIAGNOSIS_INPUT: Omit<DiagnosisPromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_TEXT,
  kind: "stuck",
  problems: [
    { code: "GREEN_CHECK_FAILED", message: "story tests fails" },
    { code: "GREEN_CHECK_FAILED", message: "pnpm typecheck fails" },
  ],
  checkOutput: "FAIL packages/demo/test/unit/half.test.ts\nexpected 2 to be 2.5\n\n",
};

const STORY_FRONT = ["---", "format: 1", "id: S-1", "request: REQ-010", "title: Double and half", "component: demo", "rules: [TST-001, CODE-004]", "---", ""].join("\n");
const STORY_BODY = "## Behaviour\nDouble and half a number.\n\n## Acceptance criteria\n\n### AC-1 — Doubles\nGiven 2, then 4.\n\n## Notes\nHow each AC fails today: double does not exist.\n";

/** The verifier on a code story. */
export const VERDICT_CODE_INPUT: Omit<VerdictPromptInput, "templates"> = {
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: STORY_FRONT + STORY_BODY,
  rules: RULES,
  items: ["behaviour-described", "ac-verifiable", "rules-cited"],
  checklistText: "\nformat: 1\nitems:\n  - id: behaviour-described\n  - id: ac-verifiable\n  - id: rules-cited\n\n",
};

/** The verifier on a `kind: tests` story. */
export const VERDICT_TESTS_INPUT: Omit<VerdictPromptInput, "templates"> = {
  ...VERDICT_CODE_INPUT,
  storyText: STORY_FRONT.replace("component: demo\n", "component: demo\nkind: tests\n") + STORY_BODY,
};
