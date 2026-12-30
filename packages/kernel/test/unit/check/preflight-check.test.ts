import { describe, expect, it } from "vitest";
import * as checker from "../../../../../scripts/preflight-check.ts";

type Problem = string | { readonly message: string };
type CheckPreflight = (text: string, expected: { readonly head: string; readonly base?: string }) => readonly Problem[];

const NOT_NEEDED = "skip not needed for this change";

const { checkPreflight } = checker as unknown as { readonly checkPreflight: CheckPreflight };

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

const S1_STEPS = ["clean", "merge", "scope", "records", "gates", "accepted", "typecheck", "lint", "unused", "sast", "test-linux", "test-macos", "flaky", "shellcheck"];
const STEPS = [...S1_STEPS, "npx"];

function stepLine(name: string): string {
  return name === "test-macos" ? "step test-macos skip not macOS" : `step ${name} pass ok`;
}

function block(options: { readonly platform?: string; readonly lines?: readonly string[] } = {}): string {
  return [
    "Some pull request text.",
    "",
    "<!-- preflight v1 -->",
    "preflight v1",
    `head ${A}`,
    `base ${B}`,
    `platform ${options.platform ?? "linux"}`,
    ...(options.lines ?? STEPS.map(stepLine)),
    "result pass",
    "<!-- /preflight -->",
    "",
  ].join("\n");
}

function messages(problems: readonly Problem[]): string[] {
  return problems.map((problem: Problem) => (typeof problem === "string" ? problem : problem.message));
}

describe("preflight block checker", () => {
  it("REQ-043/S-1/AC-1 gives no problem for a computed block with the expected head", () => {
    expect(messages(checkPreflight(block(), { head: A }))).toEqual([]);
    expect(messages(checkPreflight(block(), { head: A, base: B }))).toEqual([]);
  });

  it("REQ-043/S-1/AC-1 refuses a stale head, a failed step under result pass, and a missing block", () => {
    expect(messages(checkPreflight(block(), { head: C }))).toEqual([`head is ${A}, expected ${C}`]);
    const failed = STEPS.map((name) => (name === "lint" ? "step lint fail exit 1" : stepLine(name)));
    const failedProblems = messages(checkPreflight(block({ lines: failed }), { head: A }));
    expect(failedProblems).toContain("step lint failed");
    expect(failedProblems).toContain("result pass does not follow from the steps");
    expect(messages(checkPreflight("A pull request body without any block.\n", { head: A }))).toEqual(["no preflight block"]);
  });

  it("REQ-043/S-1/AC-1 refuses a missing step and a macOS skip on darwin", () => {
    const withoutFlaky = STEPS.filter((name) => name !== "flaky").map(stepLine);
    expect(messages(checkPreflight(block({ lines: withoutFlaky }), { head: A }))).toContain("step flaky missing");
    expect(messages(checkPreflight(block({ platform: "darwin" }), { head: A }))).toContain("step test-macos skipped without its reason");
    for (const missing of ["preflight v1", `base ${B}`, "platform linux"]) {
      const malformed = block().replace(`${missing}\n`, "");
      expect(malformed).not.toBe(block());
      expect(messages(checkPreflight(malformed, { head: A })), `a block without "${missing}"`).not.toEqual([]);
    }
    const unknown = [...STEPS.map(stepLine), "step deploy pass ok"];
    expect(messages(checkPreflight(block({ lines: unknown }), { head: A })), "a block with an unknown step").not.toEqual([]);
  });

  const scoped = (kind: string, steps: readonly string[], platform = "darwin"): string =>
    block({ platform, lines: STEPS.map((name) => (name === "scope" ? `step scope pass ${kind} docs/a.md: no test reads it` : steps.includes(name) ? `step ${name} ${NOT_NEEDED}` : `step ${name} pass ok`)) });
  const CODE_STEPS = ["typecheck", "lint", "unused", "sast", "test-linux", "test-macos", "flaky", "shellcheck", "npx"];

  it("accepts the steps that a change of documents does not need, on a Mac too", () => {
    expect(messages(checkPreflight(scoped("document", CODE_STEPS), { head: A }))).toEqual([]);
    expect(messages(checkPreflight(scoped("tested-document", CODE_STEPS.filter((name) => name !== "test-linux")), { head: A }))).toEqual([]);
    expect(messages(checkPreflight(scoped("code", ["lint", "shellcheck"]), { head: A }))).toEqual([]);
  });

  it("refuses tests that a change of code, or of no known kind, says it does not need, and a check that always runs", () => {
    for (const kind of ["code", "", "documents"]) {
      const found = messages(checkPreflight(scoped(kind, ["test-linux", "test-macos"]), { head: A }));
      expect(found).toContain("step test-linux skipped without its reason");
      expect(found).toContain("step test-macos skipped without its reason");
    }
    expect(messages(checkPreflight(scoped("tested-document", ["test-linux"]), { head: A }))).toContain("step test-linux skipped without its reason");
    for (const always of ["clean", "merge", "records", "gates", "accepted"]) {
      expect(messages(checkPreflight(scoped("document", [always]), { head: A }))).toContain(`step ${always} skipped without its reason`);
    }
  });

  it("refuses a block whose security scan is missing, failed or left out for another reason than the table", () => {
    const withSast = (line: string | undefined): string[] =>
      messages(checkPreflight(block({ lines: STEPS.flatMap((name) => (name !== "sast" ? [stepLine(name)] : line === undefined ? [] : [line])) }), { head: A }));
    expect(withSast("step sast pass fx check sast exit 0")).toEqual([]);
    expect(withSast(undefined)).toContain("step sast missing");
    expect(withSast("step sast fail fx check sast exit 1")).toContain("step sast failed");
    expect(withSast("step sast skip opengrep is not installed")).toContain("step sast skipped without its reason");
  });

  it("REQ-043/S-2/AC-7 requires the npx step after shellcheck", () => {
    expect(messages(checkPreflight(block({ lines: S1_STEPS.map(stepLine) }), { head: A }))).toContain("step npx missing");
    expect(messages(checkPreflight(block({ lines: [...S1_STEPS.map(stepLine), "step npx pass"] }), { head: A }))).toEqual([]);
  });
});

describe("the machine before a preflight that starts tests", () => {
  const { lidClosed, powerState, sleepRisk } = checker;
  const lid = (state: string): string => `    |   "AppleClamshellCausesSleep" = No\n    |   "AppleClamshellState" = ${state}\n`;
  const power = (source: string, percent: number): string => `Now drawing from '${source}'\n -InternalBattery-0 (id=1)\t${String(percent)}%; discharging; present: true\n`;
  const onBattery = (percent: number) => ({ onBattery: true, percent });
  const onMains = { onBattery: false, percent: 100 };

  it("reads the lid and the power, and nothing from an answer it does not know", () => {
    expect(lidClosed(lid("Yes"))).toBe(true);
    expect(lidClosed(lid("No"))).toBe(false);
    expect(lidClosed("")).toBeUndefined();
    expect(powerState(power("Battery Power", 45))).toEqual(onBattery(45));
    expect(powerState(power("AC Power", 100))).toEqual(onMains);
    expect(powerState("Now drawing from 'AC Power'\n")).toEqual({ onBattery: false, percent: undefined });
    expect(powerState("")).toBeUndefined();
  });

  it("refuses a battery with the lid closed or below 50 %", () => {
    expect(sleepRisk(true, onBattery(100))).toEqual({ refusal: expect.stringContaining("lid") as unknown });
    expect(sleepRisk(false, onBattery(49))).toEqual({ refusal: expect.stringContaining("49 %") as unknown });
    expect(sleepRisk(undefined, onBattery(10))).toEqual({ refusal: expect.stringContaining("10 %") as unknown });
  });

  it("only warns for a closed lid on mains power", () => {
    expect(sleepRisk(true, onMains)).toEqual({ warning: expect.stringContaining("lid") as unknown });
  });

  it("says nothing of an open lid at 50 % or more, of a desktop Mac, or of an unreadable answer", () => {
    expect(sleepRisk(false, onBattery(50))).toBeUndefined();
    expect(sleepRisk(false, { onBattery: false, percent: 3 })).toBeUndefined();
    expect(sleepRisk(undefined, { onBattery: false, percent: undefined })).toBeUndefined();
    expect(sleepRisk(true, undefined)).toBeUndefined();
  });
});
