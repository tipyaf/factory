import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { needsDiagnosis, readDiagnosis } from "../../../src/story/diagnosis.ts";
import { diagnosisPrompt } from "../../../src/story/prompts.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
}

function lines(...rows: readonly string[]): string {
  return [...rows, ""].join("\n");
}

/** The diagnosis value and the problems of a `readDiagnosis` result, whichever shape it takes. */
function parts(result: unknown): { diagnosis: unknown; problems: readonly Problem[] } {
  if (Array.isArray(result)) return { diagnosis: undefined, problems: result as Problem[] };
  const value = result as Record<string, unknown>;
  const problems = Array.isArray(value["problems"]) ? (value["problems"] as Problem[]) : [];
  const diagnosis = "diagnosis" in value ? value["diagnosis"] : "cause" in value ? value : undefined;
  return { diagnosis, problems };
}

const SUMMARY = "AC-2 is a duplicate of AC-1, so no test can name it alone.";
const RECOMMENDATION = "Merge AC-1 and AC-2 in the story, then retry.";

describe("REQ-012/S-4 the verifier's diagnosis", () => {
  it("REQ-012/S-4/AC-1 reads a diagnosis with cause spec and its texts", () => {
    const result = parts(readDiagnosis(lines("format: 1", "cause: spec", `summary: ${SUMMARY}`, `recommendation: ${RECOMMENDATION}`)));
    expect(result.problems).toEqual([]);
    expect(result.diagnosis).toMatchObject({ cause: "spec", summary: SUMMARY, recommendation: RECOMMENDATION });
  });

  it("REQ-012/S-4/AC-1 refuses cause luck, naming cause", () => {
    const result = parts(readDiagnosis(lines("format: 1", "cause: luck", `summary: ${SUMMARY}`, `recommendation: ${RECOMMENDATION}`)));
    expect(result.diagnosis).toBeUndefined();
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]?.code).toBe("DIAGNOSIS_INVALID");
    expect(result.problems[0]?.message).toContain("cause");
  });

  it("REQ-012/S-4/AC-1 refuses an empty summary and an extra key, naming each", () => {
    const result = parts(readDiagnosis(lines("format: 1", "cause: test", 'summary: ""', `recommendation: ${RECOMMENDATION}`, "blame: developer")));
    expect(result.diagnosis).toBeUndefined();
    expect(result.problems).toHaveLength(2);
    for (const problem of result.problems) expect(problem.code).toBe("DIAGNOSIS_INVALID");
    for (const key of ["summary", "blame"]) expect(result.problems.some((problem) => problem.message.includes(key)), key).toBe(true);
  });

  const INPUT = {
    target: "REQ-010/S-1",
    templates: repoTemplates(),
    storyPath: ".factory/requests/REQ-010/stories/S-1.md",
    storyText: "Story text: double and half.\n",
    kind: "stuck",
    problems: [{ code: "GREEN_CHECK_FAILED", message: "the story's tests still fail" }],
    checkOutput: "FAIL math.test.ts\nexpected 4 to be 2\n",
  };

  it("REQ-012/S-4/AC-2 the prompt asks for the diagnosis file and holds the story, the kind, the problem and the check output", () => {
    const text: string = diagnosisPrompt(INPUT);
    for (const part of [".fx/diagnosis.yaml", "cause", "summary", "recommendation", "stuck", "GREEN_CHECK_FAILED", "Story text: double and half.", "expected 4 to be 2"]) {
      expect(text, part).toContain(part);
    }
  });

  it("REQ-012/S-4/AC-2 a long check output keeps only its end", () => {
    const checkOutput = "START-OF-OUTPUT\n" + "x".repeat(20_000) + "\nEND-OF-OUTPUT\n";
    const text: string = diagnosisPrompt({ ...INPUT, checkOutput });
    expect(text).toContain("END-OF-OUTPUT");
    expect(text).not.toContain("START-OF-OUTPUT");
    expect(text).toContain("characters cut]");
  });

  const DIAGNOSED = ["red_failed", "stuck", "ruling_failed", "review_red_failed"] as const;
  const NOT_DIAGNOSED = ["test_tampering", "conflict", "dispute_limit", "review_failed", "infrastructure"] as const;

  it("REQ-012/S-4/AC-3 with story_loop.diagnose, red_failed, stuck, ruling_failed and review_red_failed defects get a diagnosis", () => {
    for (const kind of DIAGNOSED) expect(needsDiagnosis(true, kind), kind).toBe(true);
  });

  it("REQ-012/S-4/AC-3 other defect kinds, and projects without story_loop.diagnose, get no diagnosis", () => {
    for (const kind of NOT_DIAGNOSED) expect(needsDiagnosis(true, kind), kind).toBe(false);
    for (const kind of DIAGNOSED) {
      expect(needsDiagnosis(false, kind), `${kind} diagnose false`).toBe(false);
      expect(needsDiagnosis(undefined, kind), `${kind} diagnose unset`).toBe(false);
    }
  });
});

describe("REQ-046/S-5 the diagnosis checks every assertion of a failing agent test", () => {
  const READ_EVERY =
    "read every failing test of the check output that an agent wrote (any test outside a `test/integration/host/` folder) and check each of its assertions against the acceptance criterion its title names";
  const CANNOT_PASS = "A test that no code meeting the criterion can pass is cause `test`: the recommendation names its file, line and assertion.";
  const INPUT = {
    target: "REQ-010/S-1",
    templates: repoTemplates(),
    storyPath: "s.md",
    storyText: "Story text: double and half.\n",
    kind: "stuck",
    problems: [{ code: "GREEN_CHECK_FAILED", message: "the story's tests still fail" }],
    checkOutput: "FAIL math.test.ts\nexpected 4 to be 2\n",
  };

  it("REQ-046/S-5/AC-1 asks to check every assertion of the failing agent tests and names a test no code can pass cause test", () => {
    const text: string = diagnosisPrompt(INPUT);
    expect(text).toContain(READ_EVERY);
    expect(text).toContain(CANNOT_PASS);
  });

  it("REQ-046/S-5/AC-1 puts that paragraph before the story line", () => {
    const rows = diagnosisPrompt(INPUT).split("\n");
    const heading = rows.indexOf("## Story (s.md)");
    const before = rows.slice(0, heading).join("\n");
    expect(heading).toBeGreaterThan(0);
    expect(before).toContain(READ_EVERY);
    expect(before).toContain(CANNOT_PASS);
  });
});
