import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { readDossier } from "../../../src/spec/dossier.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { designReadiness, planValidation, validationRecord, validationSummary } from "../../../src/story/design.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { hasStep, type StepRecord } from "../../../src/story/steps.ts";
import { ANSWERS_TEXT, DECISIONS_TEXT, DOMAIN_TEXT, QUESTIONS_TEXT } from "../../support/design-dossier.ts";

const REQUEST_PATH = ".factory/requests/REQ-010/request.md";
const DOMAIN_PATH = ".factory/requests/REQ-010/dossier/domain.md";
const ANSWERS_PATH = ".factory/requests/REQ-010/dossier/answers.md";
const AT = "2026-12-14T10:00:00.000Z";

function gate(fingerprints: Readonly<Record<string, string>>, extra: Partial<GateRecord> = {}): GateRecord {
  return { at: AT, level: "L1", stage: "design", target: "REQ-010", result: "pass", problems: [], fingerprints, overridden: false, ...extra };
}

function validated(target: string, fingerprints: Readonly<Record<string, string>>, at = AT): StepRecord {
  return { at, level: "L1", target, step: "design_validated", by: "Test Person", fingerprints };
}

/** The lines of a summary, whether it is given as lines or as one text. */
function linesOf(summary: string | readonly string[]): string[] {
  return typeof summary === "string" ? summary.split("\n") : [...summary];
}

const SAME = { [REQUEST_PATH]: "sha256:a", [DOMAIN_PATH]: "sha256:b" };
const CHANGED = { [REQUEST_PATH]: "sha256:a", [DOMAIN_PATH]: "sha256:c" };
const FIRST_ONLY = { [REQUEST_PATH]: "sha256:a" };
const PRESENT = [REQUEST_PATH, DOMAIN_PATH];

describe("REQ-032/S-4 the validation of a design dossier", () => {
  it("REQ-032/S-4/AC-1 the readiness is the latest validation of the target matching the valid gate", () => {
    const valid = gate(SAME);
    const ready = (steps: readonly StepRecord[], present: readonly string[] = PRESENT, record: GateRecord | null = valid): unknown =>
      designReadiness({ gate: record, steps: [...steps], request: "REQ-010", present: [...present] });
    expect(ready([])).toEqual({ ready: false, reason: "not-validated" });
    expect(ready([validated("REQ-010", SAME)])).toEqual({ ready: true });
    expect(ready([validated("REQ-010", CHANGED)])).toEqual({ ready: false, reason: "stale" });
    expect(ready([validated("REQ-010", FIRST_ONLY)])).toEqual({ ready: false, reason: "stale" });
    expect(ready([validated("REQ-011", SAME)])).toEqual({ ready: false, reason: "not-validated" });
    expect(ready([validated("REQ-010", SAME, "2026-12-14T10:00:00.000Z"), validated("REQ-010", CHANGED, "2026-12-14T11:00:00.000Z")])).toEqual({
      ready: false,
      reason: "stale",
    });
    expect(ready([validated("REQ-010", CHANGED, "2026-12-14T10:00:00.000Z"), validated("REQ-010", SAME, "2026-12-14T11:00:00.000Z")])).toEqual({
      ready: true,
    });
  });

  it("REQ-032/S-4/AC-1 no gate is not-gated, and a dossier file the gate did not fingerprint is stale", () => {
    expect(designReadiness({ gate: null, steps: [validated("REQ-010", SAME)], request: "REQ-010", present: PRESENT })).toEqual({
      ready: false,
      reason: "not-gated",
    });
    expect(designReadiness({ gate: gate(SAME), steps: [validated("REQ-010", SAME)], request: "REQ-010", present: [...PRESENT, ANSWERS_PATH] })).toEqual({
      ready: false,
      reason: "stale",
    });
  });

  it("REQ-032/S-4/AC-2 every refusal that applies, in order, and none for a person at a terminal on a gated dossier", () => {
    const passed = gate(SAME);
    const codes = (agentRun: boolean, interactive: boolean, record: GateRecord | null): string[] =>
      planValidation({ request: "REQ-010", interactive, agentRun, gate: record }).map((problem: Problem) => problem.code);
    expect(codes(true, true, passed)).toEqual(["DESIGN_VALIDATE_AGENT"]);
    expect(codes(false, false, passed)).toEqual(["DESIGN_VALIDATE_NOT_INTERACTIVE"]);
    expect(codes(true, false, null)).toEqual(["DESIGN_VALIDATE_AGENT", "DESIGN_VALIDATE_NOT_INTERACTIVE", "DESIGN_VALIDATE_NOT_GATED"]);
    expect(codes(false, true, null)).toEqual(["DESIGN_VALIDATE_NOT_GATED"]);
    expect(codes(false, true, passed)).toEqual([]);

    expect(planValidation({ request: "REQ-010", interactive: true, agentRun: true, gate: passed })).toEqual([
      { path: "", line: 1, code: "DESIGN_VALIDATE_AGENT", message: "fx design validate cannot run inside an agent run (FX_AGENT_RUN is set)" },
    ]);
    expect(planValidation({ request: "REQ-010", interactive: false, agentRun: false, gate: passed })).toEqual([
      { path: "", line: 1, code: "DESIGN_VALIDATE_NOT_INTERACTIVE", message: "fx design validate needs a terminal on stdin and stdout" },
    ]);
    expect(planValidation({ request: "REQ-010", interactive: true, agentRun: false, gate: null })).toEqual([
      { path: "", line: 1, code: "DESIGN_VALIDATE_NOT_GATED", message: "REQ-010 has no valid passing design gate; run fx gate design REQ-010" },
    ]);
  });

  it("REQ-032/S-4/AC-3 the summary shows the dossier, its fingerprint and its gate, and the record binds the gate's fingerprints", () => {
    // Given in the reverse of their code-unit order, so that the fingerprint needs the sort.
    const fingerprints = { [REQUEST_PATH]: "sha256:1111", [DOMAIN_PATH]: "sha256:2222" };
    const expected = fingerprintText(`${DOMAIN_PATH} sha256:2222\n${REQUEST_PATH} sha256:1111`).slice("sha256:".length, "sha256:".length + 12);
    const dossier = readDossier({ domain: DOMAIN_TEXT, decisions: DECISIONS_TEXT, questions: QUESTIONS_TEXT, answers: ANSWERS_TEXT });
    const verified = gate(fingerprints, { verifier: { run_id: "run-1", items: [] } });
    const summary = (record: GateRecord): string[] =>
      linesOf(validationSummary({ request: "REQ-010", title: "The design dossier", dossier, gate: record }));
    const lines = summary(verified);
    expect(lines).toEqual([
      "design dossier of REQ-010",
      "request: The design dossier",
      "business rules: 1",
      "decisions: 1",
      "  D-1 — Keep one dossier per request (factory)",
      "answers: 1",
      `fingerprint: ${expected}`,
      "gate: passed by the verifier",
    ]);
    expect(lines[6]).toMatch(/^fingerprint: [0-9a-f]{12}$/);
    expect(summary(gate(fingerprints, { overridden: true })).at(-1)).toBe("gate: overridden");
    expect(summary(gate(fingerprints)).at(-1)).toBe("gate: no verifier ran");

    const record = validationRecord({ at: AT, level: "L1", request: "REQ-010", by: "Test Person", gate: verified });
    expect(record).toEqual({ at: AT, level: "L1", target: "REQ-010", step: "design_validated", by: "Test Person", fingerprints });
  });

  it("REQ-032/S-4/AC-3 the design step names are step names of the target", () => {
    const records: StepRecord[] = [
      { at: AT, level: "L1", target: "REQ-010", step: "design_written" },
      { at: AT, level: "L1", target: "REQ-010", step: "design_gated" },
      { at: AT, level: "L1", target: "REQ-010", step: "design_validated", by: "Test Person", fingerprints: SAME },
    ];
    expect(hasStep(records, "REQ-010", "design_validated")).toBe(true);
    expect(hasStep(records, "REQ-010", "design_written")).toBe(true);
    expect(hasStep(records, "REQ-010", "design_gated")).toBe(true);
    expect(hasStep(records, "REQ-011", "design_validated")).toBe(false);
  });

  it("REQ-032/S-4/AC-3 a gate the verifier refused and the person overrode is shown as overridden", () => {
    // fx gate override copies the refused record, its verifier key included, and sets overridden.
    const dossier = readDossier({ domain: DOMAIN_TEXT, decisions: DECISIONS_TEXT, questions: QUESTIONS_TEXT, answers: ANSWERS_TEXT });
    const overridden = gate(SAME, { result: "fail", overridden: true, verifier: { run_id: "run-1", items: [] } });
    const lines = linesOf(validationSummary({ request: "REQ-010", title: "The design dossier", dossier, gate: overridden }));
    expect(lines.at(-1)).toBe("gate: overridden");
  });
});
