import { describe, expect, it } from "vitest";
import { lintDispute, supportTests, testTitleAt, type LintDisputeInput } from "../../../src/story/dispute.ts";
import type { LintMessage } from "../../../src/story/red.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const TARGET = "REQ-010/S-1";
const TEST_DIR = "packages/kernel/test";
const FILE = "packages/kernel/test/unit/math.test.ts";
const SOURCE = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => {',
  "  expect(double(2)).toBe(4);",
  "});",
  'it("REQ-010/S-1/AC-2 halves", () => {',
  "  expect({ value: half(4) }).toMatchObject({ value: expect.any(Number) });",
  "});",
  "",
].join("\n");
const UNSAFE = "Unsafe assignment of an `any` value.";

function lint(line: number, file = FILE): LintMessage {
  return { file, line, rule: "@typescript-eslint/no-unsafe-assignment", message: UNSAFE, severity: "error" };
}

function step(fields: Partial<StepRecord> & Pick<StepRecord, "step">): StepRecord {
  return { at: "2026-12-09T08:00:00.000Z", level: "L1", target: TARGET, ...fields };
}

function input(overrides: Partial<LintDisputeInput> = {}): LintDisputeInput {
  return {
    target: TARGET,
    testDir: TEST_DIR,
    failures: [{ name: "rule CODE-001" }],
    testLint: [lint(7)],
    sourceLint: [],
    sources: { [FILE]: SOURCE },
    records: [step({ step: "started" }), step({ step: "red" })],
    max: 2,
    ...overrides,
  };
}

describe("the dispute the factory opens when only the linter rejects a story test", () => {
  it("REQ-024/S-5/AC-1 names the test that holds the first message, its criterion and every message as evidence", () => {
    const dispute = lintDispute(input({ testLint: [lint(7), { ...lint(4), rule: "@typescript-eslint/no-unused-vars", message: "'x' is unused." }] }));
    expect(dispute).toMatchObject({ test: FILE, title: "REQ-010/S-1/AC-2 halves", criterion: "REQ-010/S-1/AC-2" });
    expect(dispute?.claim).toContain("Opened by the factory");
    expect(dispute?.claim).toContain("lint clean without changing what they prove");
    expect(dispute?.evidence).toBe(`${FILE}:7 @typescript-eslint/no-unsafe-assignment: ${UNSAFE}\n${FILE}:4 @typescript-eslint/no-unused-vars: 'x' is unused.`);
  });

  it("REQ-024/S-5/AC-1 names in the claim the linter's messages in the code, with file and line, and counts those over ten", () => {
    const warning = (line: number): LintMessage => ({ file: "packages/kernel/src/math.ts", line, rule: "@typescript-eslint/no-explicit-any", message: "Unexpected any.", severity: "warning" });
    const one = lintDispute(input({ inSources: [warning(3)] }));
    expect(one?.claim).toContain("the test is right (packages/kernel/src/math.ts:3 @typescript-eslint/no-explicit-any: Unexpected any.).");
    expect(one?.evidence).not.toContain("src/math.ts");
    const many = lintDispute(input({ inSources: Array.from({ length: 12 }, (_, index) => warning(index + 1)) }));
    expect(many?.claim).toContain("src/math.ts:10 ");
    expect(many?.claim).not.toContain("src/math.ts:11 ");
    expect(many?.claim).toContain("; and 2 more).");
    const error: LintMessage = { ...warning(99), severity: "error" };
    expect(lintDispute(input({ inSources: [...Array.from({ length: 12 }, (_, index) => warning(index + 1)), error] }))?.claim).toContain("the test is right (packages/kernel/src/math.ts:99 ");
    expect(lintDispute(input({ inSources: [] }))).toEqual(lintDispute(input()));
  });

  it("REQ-024/S-5/AC-2 leaves the problem to the developer when a story test, a pattern or a source folder fails too", () => {
    for (const name of ["story tests", "forbidden patterns", "source folders"]) {
      expect(lintDispute(input({ failures: [{ name: "rule CODE-001" }, { name }] })), name).toBeUndefined();
    }
    expect(lintDispute(input({ failures: [] }))).toBeUndefined();
  });

  it("REQ-024/S-5/AC-2 leaves the problem to the developer when the changed source files have linter messages", () => {
    expect(lintDispute(input({ sourceLint: [lint(3, "packages/kernel/src/math.ts")] }))).toBeUndefined();
  });

  it("REQ-024/S-5/AC-3 opens nothing when no message is on a file under the test folder", () => {
    expect(lintDispute(input({ testLint: [] }))).toBeUndefined();
    expect(lintDispute(input({ testLint: [lint(7, "packages/kernel/testing/math.test.ts")] }))).toBeUndefined();
  });

  it("REQ-024/S-5/AC-3 leaves out the messages on files outside the test folder", () => {
    const outside = "packages/kernel/testing/math.test.ts";
    const dispute = lintDispute(input({ testLint: [lint(3, outside), lint(7)], sources: { [FILE]: SOURCE, [outside]: SOURCE } }));
    expect(dispute?.test).toBe(FILE);
    expect(dispute?.evidence).toBe(`${FILE}:7 @typescript-eslint/no-unsafe-assignment: ${UNSAFE}`);
  });

  it("REQ-024/S-5/AC-4 opens nothing at the dispute limit or after a rejected ruling, and again after an accepted one", () => {
    const dispute = step({ step: "dispute", n: 1 });
    expect(lintDispute(input({ records: [dispute, step({ step: "dispute", n: 2 })] }))).toBeUndefined();
    expect(lintDispute(input({ records: [dispute, step({ step: "ruling", n: 1, verdict: "rejected", reason: "fine" })] }))).toBeUndefined();
    expect(lintDispute(input({ records: [dispute, step({ step: "ruling", n: 1, verdict: "accepted", reason: "fixed" })] }))?.criterion).toBe("REQ-010/S-1/AC-2");
    expect(lintDispute(input({ records: [{ ...dispute, target: "REQ-010/S-2" }, { ...dispute, target: "REQ-010/S-2", n: 2 }] }))).toBeDefined();
    expect(lintDispute(input({ records: [dispute, step({ step: "ruling", n: 1, verdict: "rejected", reason: "fine", target: "REQ-010/S-2" })] }))).toBeDefined();
    const rejected = step({ step: "ruling", n: 1, verdict: "rejected", reason: "fine" });
    expect(lintDispute(input({ records: [dispute, rejected, step({ step: "discard" })] }))).toBeUndefined();
  });

  it("REQ-024/S-5/AC-5 takes the whole criterion at the start of the title only", () => {
    const source = ['it("see REQ-010/S-1/AC-1", () => {});', 'it("REQ-010/S-12/AC-10 big", () => {});', ""].join("\n");
    expect(lintDispute(input({ testLint: [lint(1)], sources: { [FILE]: source } }))).toMatchObject({ title: "REQ-010/S-12/AC-10 big", criterion: "REQ-010/S-12/AC-10" });
  });

  it("REQ-024/S-5/AC-6 opens nothing when no test title of the file names a criterion", () => {
    expect(lintDispute(input({ sources: { [FILE]: 'it("doubles", () => {});\n' } }))).toBeUndefined();
    expect(lintDispute(input({ sources: {} }))).toBeUndefined();
  });
});

describe("REQ-064/S-2 the dispute of a support file that only the linter rejects", () => {
  const SUPPORT = "packages/kernel/test/support/reader.ts";
  const SENTENCE = ` The fault is in ${SUPPORT}, a support file that this story's red wrote.`;
  const fault = (supportOf: Readonly<Record<string, string>>) => ({ testLint: [lint(7, SUPPORT)], supportOf });

  it("REQ-064/S-2/AC-1 names the first AC title of the test that uses it, and opens nothing without one, after a rejection or at the limit", () => {
    const held = fault({ [SUPPORT]: FILE });
    const dispute = lintDispute(input(held));
    expect(dispute).toMatchObject({ test: FILE, title: "REQ-010/S-1/AC-1 doubles", criterion: "REQ-010/S-1/AC-1" });
    expect(dispute?.evidence).toBe(`${SUPPORT}:7 @typescript-eslint/no-unsafe-assignment: ${UNSAFE}`);
    expect(dispute?.claim).toContain("Opened by the factory");
    expect(dispute?.claim.endsWith(SENTENCE), dispute?.claim).toBe(true);

    const opened = step({ step: "dispute", n: 1 });
    expect(lintDispute(input(fault({ "packages/kernel/test/support/other.ts": FILE })))).toBeUndefined();
    expect(lintDispute(input({ ...held, sources: { [FILE]: 'it("doubles", () => {});\n' } }))).toBeUndefined();
    expect(lintDispute(input({ ...held, records: [opened, step({ step: "ruling", n: 1, verdict: "rejected", reason: "fine" })] }))).toBeUndefined();
    expect(lintDispute(input({ ...held, records: [opened, step({ step: "dispute", n: 2 })] }))).toBeUndefined();

    const inTest = lintDispute(input({ ...held, testLint: [lint(7)] }));
    expect(inTest?.title).toBe("REQ-010/S-1/AC-2 halves");
    expect(inTest).toEqual(lintDispute(input()));
    expect(inTest?.claim).not.toContain("The fault is in");
  });
});

describe("the test title at a line", () => {
  it("REQ-024/S-5/AC-7 is the last test starting at or before the line, else the first test of the file", () => {
    expect(testTitleAt(SOURCE, 3)).toBe("REQ-010/S-1/AC-1 doubles");
    expect(testTitleAt(SOURCE, 5)).toBe("REQ-010/S-1/AC-1 doubles");
    expect(testTitleAt(SOURCE, 6)).toBe("REQ-010/S-1/AC-2 halves");
    expect(testTitleAt(SOURCE, 1)).toBe("REQ-010/S-1/AC-1 doubles");
    expect(testTitleAt("const x = 1;\n", 1)).toBeUndefined();
  });

  it("REQ-024/S-5/AC-8 skips the tests whose title names no criterion", () => {
    const mixed = ['it("REQ-010/S-1/AC-1 doubles", () => {', "});", 'it("a helper works", () => {});', ""].join("\n");
    expect(testTitleAt(mixed, 3)).toBe("REQ-010/S-1/AC-1 doubles");
  });

  it("REQ-024/S-5/AC-8 finds a title that is a prefix of the one before it on its own line", () => {
    const prefixed = ['it("REQ-010/S-1/AC-1 doubles twice", () => {});', 'it("REQ-010/S-1/AC-1 doubles", () => {});', ""].join("\n");
    expect(testTitleAt(prefixed, 1)).toBe("REQ-010/S-1/AC-1 doubles twice");
    expect(testTitleAt(prefixed, 2)).toBe("REQ-010/S-1/AC-1 doubles");
  });

  it("REQ-024/S-5/AC-8 finds a title repeated in the file at its own call", () => {
    const repeated = ['// REQ-010/S-1/AC-2 halves', 'it("REQ-010/S-1/AC-1 doubles", () => {});', 'it("REQ-010/S-1/AC-2 halves", () => {});', ""].join("\n");
    expect(testTitleAt(repeated, 1)).toBe("REQ-010/S-1/AC-1 doubles");
    expect(testTitleAt(repeated, 3)).toBe("REQ-010/S-1/AC-2 halves");
  });
});

describe("REQ-064/S-2 the support files of a story", () => {
  it("REQ-064/S-2/AC-1 a changed file that a story test imports, but neither a story test nor a host test", () => {
    const reader = `${TEST_DIR}/support/reader.ts`;
    const other = `${TEST_DIR}/unit/other.test.ts`;
    const host = `${TEST_DIR}/integration/host/reach.test.ts`;
    const imports = { [FILE]: [reader, other, host] };
    expect(supportTests({ componentPath: "packages/kernel", changed: [host, other, reader], storyTests: [FILE, other], imports })).toEqual({ [reader]: FILE });
  });
});
