import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StepRecord } from "./steps.ts";

export interface Dispute {
  readonly test: string;
  readonly title: string;
  readonly criterion: string;
  readonly claim: string;
  readonly evidence: string;
}

export interface DisputeRead {
  readonly dispute?: Dispute;
  readonly problems: readonly Problem[];
}

export type Verdict = "accepted" | "rejected";

export interface Ruling {
  readonly verdict: Verdict;
  readonly reason: string;
}

export interface RulingRead {
  readonly ruling?: Ruling;
  readonly problems: readonly Problem[];
}

const FULL_AC_ID = /^REQ-\d+\/S-\d+\/AC-\d+$/;

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Checks an agent output file against its keys; returns the values and the problems. Pure. */
export function readKeys(
  text: string,
  code: string,
  keys: readonly string[],
  check: (key: string, value: string) => string | undefined,
): { values?: Record<string, string>; problems: Problem[] } {
  let data: unknown;
  try {
    data = parse(text);
  } catch {
    data = undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { problems: [problem(code, "the file is not a YAML mapping", 1)] };
  }
  const map = data as Record<string, unknown>;
  const problems: Problem[] = [];
  if (map["format"] !== 1) problems.push(problem(code, "`format` must be 1", 1));
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = map[key];
    if (!Object.hasOwn(map, key)) {
      problems.push(problem(code, `missing key \`${key}\``, 1));
    } else if (!isText(value)) {
      problems.push(problem(code, `\`${key}\` must be a non-empty text`, 1));
    } else {
      const reason = check(key, value);
      if (reason === undefined) values[key] = value;
      else problems.push(problem(code, `\`${key}\` ${reason}`, 1));
    }
  }
  for (const key of Object.keys(map)) {
    if (key !== "format" && !keys.includes(key)) problems.push(problem(code, `unknown key \`${key}\``, 1));
  }
  return problems.length > 0 ? { problems } : { values, problems };
}

/** Reads the text of `.fx/dispute.yaml`: the dispute or its problems. Pure. */
export function readDispute(text: string): DisputeRead {
  const keys = ["test", "title", "criterion", "claim", "evidence"];
  const { values, problems } = readKeys(text, "DISPUTE_INVALID", keys, (key, value) =>
    key === "criterion" && !FULL_AC_ID.test(value) ? "must be a full AC ID (REQ-<n>/S-<n>/AC-<n>)" : undefined,
  );
  if (values === undefined) return { problems };
  return {
    dispute: {
      test: values["test"] ?? "",
      title: values["title"] ?? "",
      criterion: values["criterion"] ?? "",
      claim: values["claim"] ?? "",
      evidence: values["evidence"] ?? "",
    },
    problems,
  };
}

/** Reads the text of a ruling file: the ruling or its problems. Pure. */
export function readRuling(text: string): RulingRead {
  const { values, problems } = readKeys(text, "RULING_INVALID", ["verdict", "reason"], (key, value) =>
    key === "verdict" && value !== "accepted" && value !== "rejected" ? "must be `accepted` or `rejected`" : undefined,
  );
  if (values === undefined) return { problems };
  return {
    ruling: { verdict: values["verdict"] === "accepted" ? "accepted" : "rejected", reason: values["reason"] ?? "" },
    problems,
  };
}

export type DisputePlan = { readonly action: "record"; readonly n: number } | { readonly action: "limit" };

/** Number the next dispute of the target, or stop at the limit (ADR-0011). Pure. */
export function planDispute(records: readonly StepRecord[], target: string, max: number): DisputePlan {
  const k = records.filter((record) => record.target === target && record.step === "dispute").length;
  return k < max ? { action: "record", n: k + 1 } : { action: "limit" };
}

/** The latest dispute of the target when no ruling of the target has the same number. Pure. */
export function openDispute(records: readonly StepRecord[], target: string): StepRecord | undefined {
  const latest = records.findLast((record) => record.target === target && record.step === "dispute");
  if (latest === undefined) return undefined;
  const ruled = records.some((record) => record.target === target && record.step === "ruling" && record.n === latest.n);
  return ruled ? undefined : latest;
}

/** What a verdict may not change: a rejection touches nothing, an acceptance touches only the test folder. Pure. */
export function rulingProblems(input: { readonly verdict: Verdict; readonly changed: readonly string[]; readonly testDir: string }): Problem[] {
  const { verdict, changed, testDir } = input;
  if (verdict === "rejected") {
    return changed.length > 0 ? [problem("RULING_TOUCHED_TESTS", `a rejected dispute must change no file; changed: ${changed.join(", ")}`, 1)] : [];
  }
  if (changed.length === 0) return [problem("RULING_NO_CHANGE", "an accepted dispute must change the disputed test, but no file changed", 1)];
  const outside = changed.filter((path) => !path.startsWith(`${testDir}/`));
  return outside.length > 0 ? [problem("RULING_TOUCHED_CODE", `an accepted dispute may only change files under ${testDir}/; changed: ${outside.join(", ")}`, 1)] : [];
}
