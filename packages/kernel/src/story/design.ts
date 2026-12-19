import { fingerprintText } from "../gate/fingerprint.ts";
import { problem } from "../spec/common.ts";
import type { Dossier } from "../spec/dossier.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord } from "../state/records.ts";
import type { StepRecord } from "./steps.ts";

export type DesignReadiness = { readonly ready: true } | { readonly ready: false; readonly reason: "not-gated" | "not-validated" | "stale" };

function sameFingerprints(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

/** Whether the latest validation of the request is of exactly the dossier the valid gate fingerprinted (REQ-032/S-4). Pure. */
export function designReadiness(input: {
  readonly gate: GateRecord | null;
  readonly steps: readonly StepRecord[];
  readonly request: string;
  readonly present: readonly string[];
}): DesignReadiness {
  const { gate, steps, request, present } = input;
  if (gate === null) return { ready: false, reason: "not-gated" };
  const latest = steps.findLast((record) => record.target === request && record.step === "design_validated");
  if (latest === undefined) return { ready: false, reason: "not-validated" };
  const matches = latest.fingerprints !== undefined && sameFingerprints(latest.fingerprints, gate.fingerprints);
  const covered = present.every((path) => Object.hasOwn(gate.fingerprints, path));
  return matches && covered ? { ready: true } : { ready: false, reason: "stale" };
}

const READINESS_MESSAGES = {
  "not-gated": (request: string): string => `the dossier of ${request} has no valid passing design gate; run fx gate design ${request}`,
  "not-validated": (request: string): string => `the dossier of ${request} is not validated; run fx design validate ${request}`,
  stale: (request: string): string => `the validation of the dossier of ${request} is out of date; run fx design validate ${request}`,
} as const;

/** The problem a stage reports when the dossier of the request is not ready; null when it is (REQ-032/S-7). Pure. */
export function designReadinessProblem(request: string, readiness: DesignReadiness): Problem | null {
  if (readiness.ready) return null;
  return { ...problem("BREAKDOWN_DESIGN_NOT_VALIDATED", READINESS_MESSAGES[readiness.reason](request), 1), path: `.factory/requests/${request}/dossier` };
}

function refusal(code: string, message: string): Problem {
  return { ...problem(code, message, 1), path: "" };
}

/** The reasons `fx design validate` refuses, every one that applies, in order. Pure. */
export function planValidation(input: {
  readonly request: string;
  readonly interactive: boolean;
  readonly agentRun: boolean;
  readonly gate: GateRecord | null;
}): Problem[] {
  const problems: Problem[] = [];
  if (input.agentRun) problems.push(refusal("DESIGN_VALIDATE_AGENT", "fx design validate cannot run inside an agent run (FX_AGENT_RUN is set)"));
  if (!input.interactive) problems.push(refusal("DESIGN_VALIDATE_NOT_INTERACTIVE", "fx design validate needs a terminal on stdin and stdout"));
  if (input.gate === null) problems.push(refusal("DESIGN_VALIDATE_NOT_GATED", `${input.request} has no valid passing design gate; run fx gate design ${input.request}`));
  return problems;
}

/** Shows control characters of dossier text as `\u{..}` escapes so that they cannot drive the terminal. */
function printable(text: string): string {
  return Array.from(text, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || (code >= 0x7f && code <= 0x9f) ? `\\u{${code.toString(16)}}` : char;
  }).join("");
}

/** The lines that show the person what they validate. Pure. */
export function validationSummary(input: {
  readonly request: string;
  readonly title: string;
  readonly dossier: Dossier;
  readonly gate: GateRecord;
}): string[] {
  const { dossier, gate } = input;
  const text = Object.entries(gate.fingerprints)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, fingerprint]) => `${path} ${fingerprint}`)
    .join("\n");
  const hash = fingerprintText(text).slice("sha256:".length, "sha256:".length + 12);
  const verdict = gate.overridden ? "overridden" : gate.verifier !== undefined ? "passed by the verifier" : "no verifier ran";
  return [
    `design dossier of ${input.request}`,
    `request: ${printable(input.title)}`,
    `business rules: ${String(dossier.businessRules.length)}`,
    `decisions: ${String(dossier.decisions.length)}`,
    ...dossier.decisions.map((decision) => `  ${printable(decision.id)} — ${printable(decision.title)} (${printable(decision.decidedBy)})`),
    `answers: ${String(dossier.answers.length)}`,
    `fingerprint: ${hash}`,
    `gate: ${verdict}`,
  ];
}

/** The step record of a validation, bound to the gate's fingerprints. Pure. */
export function validationRecord(input: {
  readonly at: string;
  readonly level: string;
  readonly request: string;
  readonly by: string;
  readonly gate: GateRecord;
}): StepRecord {
  return { at: input.at, level: input.level, target: input.request, step: "design_validated", by: input.by, fingerprints: input.gate.fingerprints };
}
