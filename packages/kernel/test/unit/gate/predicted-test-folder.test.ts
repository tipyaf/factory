import { describe, expect, it } from "vitest";
import { predictedInTestFolder } from "../../../src/gate/decisions.ts";

const COMPONENT = "packages/kernel";

interface Problem {
  readonly code: string;
  readonly message: string;
  readonly line?: number;
}

/** Accepts a single problem, a list of problems or nothing, so the tests hold whichever shape the function returns. */
function problemsOf(result: unknown): Problem[] {
  if (result === undefined || result === null) return [];
  return (Array.isArray(result) ? result : [result]) as Problem[];
}

const PREDICTED = [
  "packages/kernel/src/math.ts",
  "packages/kernel/test/support/temp-root.ts",
  "packages/kernel/test/fixtures/prompts/fix-red.txt",
  "packages/kernel/test/unit/math.test.ts",
  "packages/kernel/test/integration/host/probe.test.ts",
  "packages/kernel/src/../test/support/other.ts",
  "scripts/macos-integration-tests.txt",
  "packages/spike/test/support/x.ts",
];

const REFUSED = ["packages/kernel/test/support/temp-root.ts", "packages/kernel/test/fixtures/prompts/fix-red.txt", "packages/kernel/src/../test/support/other.ts"];

const ALLOWED = [
  "packages/kernel/src/math.ts",
  "packages/kernel/test/unit/math.test.ts",
  "packages/kernel/test/integration/host/probe.test.ts",
  "scripts/macos-integration-tests.txt",
  "packages/spike/test/support/x.ts",
];

/** The path a problem's message names between its first pair of backticks. */
function namedPath(problem: Problem): string {
  return problem.message.split("`")[1] ?? "";
}

describe("predictedInTestFolder", () => {
  it("REQ-049/S-2/AC-1 refuses the three support files under the test folder, in the order listed", () => {
    const problems = problemsOf(predictedInTestFolder({ predictedFiles: PREDICTED, componentPath: COMPONENT, kind: "code" }));
    expect(problems.map((problem) => problem.code)).toEqual(["PREDICTED_FILE_IN_TEST_FOLDER", "PREDICTED_FILE_IN_TEST_FOLDER", "PREDICTED_FILE_IN_TEST_FOLDER"]);
    expect(problems.map(namedPath)).toEqual(REFUSED);
    expect(problems[0]?.message).toBe(
      "`packages/kernel/test/support/temp-root.ts` is a support file under `packages/kernel/test/`, which no developer run can write; name it in the story's Notes as the test author's or a person's file and leave it out of predicted_files",
    );
    expect(problems[0]?.line).toBe(1);
  });

  it("REQ-049/S-2/AC-1 gives no problem for the src path, the test files, the macOS list and another component's path", () => {
    const problems = problemsOf(predictedInTestFolder({ predictedFiles: PREDICTED, componentPath: COMPONENT, kind: "code" }));
    expect(problems).toHaveLength(3);
    for (const path of ALLOWED) {
      expect(problems.map(namedPath)).not.toContain(path);
      expect(problemsOf(predictedInTestFolder({ predictedFiles: [path], componentPath: COMPONENT, kind: "code" })), path).toEqual([]);
    }
  });

  it("REQ-049/S-2/AC-1 a path that climbs out of the test folder with .. is not refused, one that climbs into it is", () => {
    const problems = problemsOf(
      predictedInTestFolder({
        predictedFiles: ["packages/kernel/test/../src/helper.ts", "packages/kernel/src/../test/support/other.ts"],
        componentPath: COMPONENT,
        kind: "code",
      }),
    );
    expect(problems.map(namedPath)).toEqual(["packages/kernel/src/../test/support/other.ts"]);
  });
});

describe("predictedInTestFolder for a test-only story", () => {
  const predicted = ["packages/kernel/test/support/temp-root.ts", "packages/kernel/test/unit/math.test.ts"];

  it("REQ-049/S-2/AC-2 gives nothing for kind tests and refuses the support file for kind code", () => {
    expect(problemsOf(predictedInTestFolder({ predictedFiles: predicted, componentPath: COMPONENT, kind: "tests" }))).toEqual([]);
    const problems = problemsOf(predictedInTestFolder({ predictedFiles: predicted, componentPath: COMPONENT, kind: "code" }));
    expect(problems.map((problem) => problem.code)).toEqual(["PREDICTED_FILE_IN_TEST_FOLDER"]);
    expect(problems.map(namedPath)).toEqual(["packages/kernel/test/support/temp-root.ts"]);
  });
});
