import type { Problem } from "../spec/read.ts";
import { readKeys } from "./dispute.ts";

export const CAUSES = ["test", "code", "spec", "environment"] as const;
export type Cause = (typeof CAUSES)[number];

export interface Diagnosis {
  readonly cause: Cause;
  readonly summary: string;
  readonly recommendation: string;
}

export interface DiagnosisRead {
  readonly diagnosis?: Diagnosis;
  readonly problems: readonly Problem[];
}

export const DIAGNOSED_KINDS: readonly string[] = ["red_failed", "stuck", "ruling_failed", "review_red_failed"];

/** True when a defect of this kind gets a verifier diagnosis: `story_loop.diagnose` is on and the kind calls for it. Pure. */
export function needsDiagnosis(enabled: boolean | undefined, kind: string): boolean {
  return enabled === true && DIAGNOSED_KINDS.includes(kind);
}

/** Reads the text of `.fx/diagnosis.yaml`: the diagnosis or its problems. Pure. */
export function readDiagnosis(text: string): DiagnosisRead {
  const { values, problems } = readKeys(text, "DIAGNOSIS_INVALID", ["cause", "summary", "recommendation"], (key, value) =>
    key === "cause" && !(CAUSES as readonly string[]).includes(value) ? `must be one of ${CAUSES.join(", ")}` : undefined,
  );
  if (values === undefined) return { problems };
  const cause = CAUSES.find((item) => item === values["cause"]) ?? "code";
  return { diagnosis: { cause, summary: values["summary"] ?? "", recommendation: values["recommendation"] ?? "" }, problems };
}
