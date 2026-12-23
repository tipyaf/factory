import { describe, expect, it } from "vitest";
import { checkUsable } from "../../../src/rules/answers.ts";
import { parseGate, parseRun, parseStep } from "../../../src/rules/boundary.ts";

type Fields = Readonly<Record<string, unknown>>;

const MARKER = "zebra-quartz";
const FREE = `${MARKER} a free text`;
const AT = "2026-12-20T10:00:00.000Z";
const RUN_ID = "run-20261220T100000000Z-0001";
const TOKENS = { input: 1, cache_write_5m: 2, cache_write_1h: 3, cache_read: 4, output: 5 };

const RUN: Fields = {
  run_id: RUN_ID,
  at: AT,
  level: FREE,
  target: "REQ-010/S-1",
  step: "review_red",
  agent: "test-author",
  attempt: 2,
  engine: "claude-code",
  engine_version: "2.1.307",
  models: { [FREE]: TOKENS },
  requested_model: "claude-opus-5-6",
  effort: "medium",
  tokens: TOKENS,
  duration_ms: 1200,
  turns: 7,
  cost_reported: 0.5,
  cost_computed: 0.25,
  status: "error",
  raw_ref: `.factory/state/raw/${MARKER}.jsonl`,
  reason: { code: "engine_error", message: FREE },
  unknown_key: FREE,
};
const GATE: Fields = {
  at: AT,
  level: FREE,
  target: "REQ-010",
  stage: "specs",
  result: "fail",
  overridden: true,
  problems: [
    { path: FREE, line: 1, code: "AC_MISSING", message: FREE },
    { path: FREE, line: 2, code: "FORMAT_2", message: FREE },
  ],
  fingerprints: { [FREE]: FREE },
  verifier: { run_id: RUN_ID, key: FREE, items: [{ id: "english", verdict: "pass" }, { id: "rules-respected", verdict: "refuse", reason: FREE }] },
  unknown_key: FREE,
};
const STEP: Fields = {
  at: AT,
  level: FREE,
  target: "REQ-010/S-1",
  step: "ruling",
  kind: "stuck",
  stage: "build",
  result: "pass",
  verdict: "accepted",
  n: 2,
  attempt: 3,
  run_id: RUN_ID,
  reason: FREE,
  unknown_key: FREE,
};

/** The row of a record, whose text holds these fields. */
function row(fields: Fields, target: string | null = "REQ-010/S-1") {
  return { id: 7, at: AT, target, text: JSON.stringify(fields), onMain: true };
}

function without(fields: Fields, name: string): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => key !== name));
}

function expectClosed(value: unknown, label: string): void {
  const text = JSON.stringify(value);
  expect(text, label).not.toContain(MARKER);
  expect(text, label).not.toContain("unknown_key");
}

describe("REQ-060/S-2 what is read from a record", () => {
  it("REQ-060/S-2/AC-1 a sound row gives its listed fields, with no unknown key and no free text", () => {
    const run = parseRun(row(RUN));
    expect(run).toMatchObject({
      run_id: RUN_ID,
      at: AT,
      target: "REQ-010/S-1",
      step: "review_red",
      agent: "test-author",
      attempt: 2,
      engine_version: "2.1.307",
      requested_model: "claude-opus-5-6",
      effort: "medium",
      tokens: TOKENS,
      duration_ms: 1200,
      turns: 7,
      cost_reported: 0.5,
      cost_computed: 0.25,
      status: "error",
      raw_ref: "",
    });
    expect(run?.reason?.code).toBe("engine_error");
    expectClosed(run, "run");
    const costless = { ...RUN, cost_computed: null, cost_reported: null, duration_ms: null };
    expect(parseRun(row(costless))).toMatchObject({ cost_computed: null, cost_reported: null, duration_ms: null });

    expect(parseGate(row(GATE, "REQ-010"))).toEqual({
      stage: "specs",
      result: "fail",
      overridden: true,
      problem_codes: ["AC_MISSING", "FORMAT_2"],
      verifier: [{ id: "english", verdict: "pass" }, { id: "rules-respected", verdict: "refuse" }],
    });
    expect(parseGate(row(without(GATE, "verifier")))?.verifier).toBeNull();

    expect(parseStep(row(STEP))).toEqual({
      step: "ruling",
      kind: "stuck",
      stage: "build",
      result: "pass",
      verdict: "accepted",
      n: 2,
      attempt: 3,
      run_id: RUN_ID,
    });
    expect(parseStep(row({ at: AT, level: "L1", target: "REQ-010/S-1", step: "landed" }))).toEqual({
      step: "landed",
      kind: null,
      stage: null,
      result: null,
      verdict: null,
      n: null,
      attempt: null,
      run_id: null,
    });
  });

  it("REQ-060/S-2/AC-1 a needed field that is missing or free text gives null, and an optional one of another form is null", () => {
    for (const name of ["run_id", "step", "agent", "attempt", "tokens", "status", "cost_computed", "cost_reported", "duration_ms"]) {
      expect(parseRun(row(without(RUN, name))), `run without ${name}`).toBeNull();
      expect(parseRun(row({ ...RUN, [name]: FREE })), `run with a free ${name}`).toBeNull();
    }
    expect(parseRun(row(RUN, null)), "run without a target").toBeNull();
    expect(parseRun(row({ ...RUN, tokens: without(TOKENS, "output") })), "run without output tokens").toBeNull();
    for (const name of ["stage", "result", "overridden", "problems"]) {
      expect(parseGate(row(without(GATE, name))), `gate without ${name}`).toBeNull();
      expect(parseGate(row({ ...GATE, [name]: FREE })), `gate with a free ${name}`).toBeNull();
    }
    expect(parseStep(row(without(STEP, "step")))).toBeNull();
    expect(parseStep(row({ ...STEP, step: FREE }))).toBeNull();

    const run = parseRun(row({ ...RUN, engine_version: FREE, requested_model: FREE, effort: FREE, turns: FREE, reason: { code: FREE, message: FREE } }));
    expect(run).toMatchObject({ run_id: RUN_ID, engine_version: null, requested_model: null, effort: null, turns: null });
    expect(run?.reason?.code ?? null).toBeNull();
    expectClosed(run, "run with free words");
    expect(parseGate(row({ ...GATE, verifier: FREE }))).toMatchObject({ stage: "specs", verifier: null });
    const optional = ["kind", "stage", "result", "verdict", "n", "attempt", "run_id"];
    const free = Object.fromEntries(optional.map((name) => [name, FREE]));
    const none = Object.fromEntries(optional.map((name) => [name, null]));
    expect(parseStep(row({ ...STEP, ...free }))).toEqual({ step: "ruling", ...none });

    // However it reads a code or an item of another form, no free text leaves.
    expectClosed(parseGate(row({ ...GATE, problems: [{ code: FREE, message: FREE }] })), "gate with a free code");
    expectClosed(parseGate(row({ ...GATE, verifier: { run_id: RUN_ID, items: [{ id: FREE, verdict: FREE }] } })), "gate with a free item");
  });

  it("REQ-060/S-2/AC-1 the bounds of a check that is used again, of a word and of a code", () => {
    const check = { startedAt: 1000, importId: 3 };
    expect(checkUsable(check, 6000, 3)).toBe(true);
    expect(checkUsable(check, 6001, 3)).toBe(false);
    expect(checkUsable(check, 6000, 4)).toBe(false);
    expect(checkUsable(check, 6001, 4)).toBe(false);
    expect(checkUsable(check, 6000, null)).toBe(false);

    const stepOf = (step: string) => parseStep(row({ ...STEP, step }))?.step ?? null;
    const word = `a${"0".repeat(63)}`;
    expect(stepOf(word)).toBe(word);
    for (const refused of [`${word}0`, "Red", "0red", "red\n", ""]) expect(stepOf(refused), JSON.stringify(refused)).toBeNull();
    const code = `A${"0".repeat(63)}`;
    expect(parseGate(row({ ...GATE, problems: [{ code, message: FREE }] }))?.problem_codes).toEqual([code]);
    expect(JSON.stringify(parseGate(row({ ...GATE, problems: [{ code: `${code}0`, message: FREE }] })))).not.toContain(code);
    for (const [version, read] of [["2", "2"], ["2.1.3.4", "2.1.3.4"], ["2.1.3.4.5", null], ["2.1-beta", null]] as const) {
      expect(parseRun(row({ ...RUN, engine_version: version })), version).toMatchObject({ engine_version: read });
    }
  });
});
