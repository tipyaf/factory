import { describe, expect, it } from "vitest";
import { reusableVerdict, VERDICT_KEY_FORMAT, verdictKey } from "../../../src/gate/verdict-key.ts";
import { NO_TOKENS } from "../../../src/measure/claude-code-output.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { quote } from "../../../src/story/prompts.ts";
import { verifyStep, type StepRecord } from "../../../src/story/steps.ts";
import { databaseUrl, PLAIN_VALUE } from "../../support/fake-secrets.ts";

const INPUT = {
  format: VERDICT_KEY_FORMAT,
  prompt: "Judge the story REQ-010/S-2.\nWrite .fx/verdict.yaml.\n",
  playbook: "# Verifier\nYou judge the semantic items.\n",
  model: "claude-opus-5-5",
  effort: "high",
  claudeCodeVersion: "2.1.307",
  dependsOn: ["---\nid: S-1\n---\nDouble and half.\n", "---\nid: S-3\n---\nCube.\n"],
  secrets: { known: [], allowed: new Set<string>() },
};

describe("REQ-050/S-3 the verdict key", () => {
  it("REQ-050/S-3/AC-1 the key is stable and changes with every part of the verifier's input", () => {
    expect(VERDICT_KEY_FORMAT).toBe(2);
    const key = verdictKey(INPUT);
    expect(key).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(verdictKey({ ...INPUT, dependsOn: [...INPUT.dependsOn] })).toBe(key);
    const [first = "", second = ""] = INPUT.dependsOn;
    const variants = [
      { ...INPUT, prompt: INPUT.prompt.replace("Judge", "Juge") },
      { ...INPUT, playbook: INPUT.playbook.replace("judge", "Judge") },
      { ...INPUT, model: "claude-sonnet-5-5" },
      { ...INPUT, effort: "medium" },
      { ...INPUT, claudeCodeVersion: "2.1.308" },
      { ...INPUT, format: VERDICT_KEY_FORMAT + 1 },
      { ...INPUT, dependsOn: [first.replace("half", "halve"), second] },
      { ...INPUT, dependsOn: [second, first] },
      { ...INPUT, dependsOn: [first] },
      { ...INPUT, prompt: `${INPUT.prompt}# Verifier\n`, playbook: "You judge the semantic items.\n" },
    ];
    const keys = variants.map((variant) => verdictKey(variant));
    for (const variantKey of keys) expect(variantKey).not.toBe(key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("REQ-050/S-3/AC-1 line ends of the prompt do not change the key", () => {
    const unix = verdictKey(INPUT);
    expect(verdictKey({ ...INPUT, prompt: INPUT.prompt.replace(/\n/g, "\r\n") })).toBe(unix);
    expect(verdictKey({ ...INPUT, prompt: INPUT.prompt.replace(/\n/g, " ") })).not.toBe(unix);
  });

  it("REQ-050/S-3/AC-1 the key, which a committed record holds, is made from no secret", () => {
    const secrets = { known: [{ name: "GH_TOKEN", value: PLAIN_VALUE }], allowed: new Set<string>() };
    const keyWith = (place: (text: string) => object, text: string): string => verdictKey({ ...INPUT, secrets, ...place(text) });
    const places: Readonly<Record<string, (text: string) => object>> = {
      prompt: (text) => ({ prompt: `Judge ${text}.\n` }),
      quotation: (text) => ({ prompt: `Judge this.\n${quote("plan.md", `the plan: ${text}`)}\n` }),
      playbook: (text) => ({ playbook: text }),
      dependsOn: (text) => ({ dependsOn: [text] }),
    };
    for (const [name, place] of Object.entries(places)) {
      const key = keyWith(place, databaseUrl("app", "spring2026"));
      expect.soft(keyWith(place, databaseUrl("app", "summer2026")), name).toBe(key);
      expect.soft(keyWith(place, "[masked:database-url]localhost"), `${name}: the key of the masked text`).toBe(key);
      expect.soft(keyWith(place, PLAIN_VALUE), `${name}: a known value`).toBe(keyWith(place, "[masked:GH_TOKEN]"));
    }
  });
});

const TARGET = "REQ-010/S-1";
const AT = "2026-12-22T10:00:00.000Z";
const ITEMS = [
  { id: "behaviour-described", verdict: "pass" as const },
  { id: "ac-verifiable", verdict: "pass" as const },
];

function gate(fields: Partial<GateRecord> = {}): GateRecord {
  return {
    at: AT,
    level: "L0",
    stage: "specs",
    target: TARGET,
    result: "pass",
    problems: [],
    fingerprints: {},
    overridden: false,
    verifier: { run_id: "run-1", key: "K", items: ITEMS },
    ...fields,
  };
}

function run(fields: Partial<RunRecord> = {}): RunRecord {
  return {
    run_id: "run-1",
    at: AT,
    level: "L0",
    target: TARGET,
    step: "verify",
    agent: "verifier",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: NO_TOKENS,
    duration_ms: 1000,
    turns: 1,
    cost_reported: 0.1,
    cost_computed: 0.1,
    status: "success",
    raw_ref: "raw/run-1.jsonl",
    ...fields,
  };
}

function step(fields: { runId?: string; stage?: string; target?: string } = {}): StepRecord {
  return verifyStep({ at: AT, level: "L0", target: fields.target ?? TARGET, runId: fields.runId ?? "run-1", stage: fields.stage ?? "specs", result: "pass" });
}

const RUNS = [run()];
const STEPS = [step()];

describe("REQ-050/S-3 the reusable verdict", () => {
  it("REQ-050/S-3/AC-2 the latest plain record with the same key and a verifier run is reused", () => {
    const plain = gate();
    const older = gate({ verifier: { run_id: "run-0", key: "OLD", items: ITEMS } });
    const otherTarget = gate({ target: "REQ-010/S-2", verifier: { run_id: "run-9", key: "OTHER", items: ITEMS } });
    expect(reusableVerdict([older, plain, otherTarget], RUNS, STEPS, "specs", TARGET, "K")).toEqual(plain);
    const refused = gate({ result: "fail", verifier: { run_id: "run-1", key: "K", items: [{ id: "ac-verifiable", verdict: "refuse", reason: "AC-1 has no observable result" }] } });
    expect(reusableVerdict([refused], RUNS, STEPS, "specs", TARGET, "K")).toEqual(refused);
    const reused = gate({ verifier: { run_id: "run-1", key: "K", reused_from: "run-1", items: ITEMS } });
    expect(reusableVerdict([plain, reused], RUNS, STEPS, "specs", TARGET, "K")).toEqual(reused);
  });

  it("REQ-050/S-3/AC-2 a latest record that is not plain, not of that key, or of another stage or target is not reused", () => {
    const plain = gate();
    const noVerifier: GateRecord = { at: AT, level: "L0", stage: "specs", target: TARGET, result: "pass", problems: [], fingerprints: {}, overridden: false };
    const variants: { name: string; records: GateRecord[] }[] = [
      { name: "no verifier", records: [plain, noVerifier] },
      { name: "a verifier with no key", records: [plain, gate({ verifier: { run_id: "run-1", items: ITEMS } })] },
      { name: "overridden", records: [gate({ overridden: true })] },
      { name: "overridden after a plain record", records: [plain, gate({ overridden: true })] },
      { name: "another key", records: [gate({ verifier: { run_id: "run-1", key: "L", items: ITEMS } })] },
      { name: "a later record with another key", records: [plain, gate({ at: "2026-12-22T11:00:00.000Z", verifier: { run_id: "run-1", key: "L", items: ITEMS } })] },
      { name: "another target", records: [gate({ target: "REQ-010/S-2" })] },
      { name: "another stage", records: [gate({ stage: "design" })] },
    ];
    for (const variant of variants) {
      expect(reusableVerdict(variant.records, RUNS, STEPS, "specs", TARGET, "K"), variant.name).toBeUndefined();
    }
    expect(reusableVerdict([], RUNS, STEPS, "specs", TARGET, "K")).toBeUndefined();
  });

  it("REQ-050/S-3/AC-2 a plain record whose run is not a verifier run with its verify step is not reused", () => {
    const records = [gate()];
    const variants: { name: string; runs: RunRecord[]; steps: StepRecord[] }[] = [
      { name: "no run", runs: [], steps: STEPS },
      { name: "a run of another ID", runs: [run({ run_id: "run-2" })], steps: STEPS },
      { name: "a run of another agent", runs: [run({ agent: "reviewer" })], steps: STEPS },
      { name: "a run of another step", runs: [run({ step: "review" })], steps: STEPS },
      { name: "a run of another target", runs: [run({ target: "REQ-010/S-2" })], steps: STEPS },
      { name: "no verify step", runs: RUNS, steps: [] },
      { name: "a verify step of another run", runs: RUNS, steps: [step({ runId: "run-2" })] },
      { name: "a verify step of another stage", runs: RUNS, steps: [step({ stage: "design" })] },
      { name: "a verify step of another target", runs: RUNS, steps: [step({ target: "REQ-010/S-2" })] },
    ];
    for (const variant of variants) {
      expect(reusableVerdict(records, variant.runs, variant.steps, "specs", TARGET, "K"), variant.name).toBeUndefined();
    }
  });
});

describe("REQ-050/S-3 the reusable verdict needs stored items", () => {
  it("REQ-050/S-3/AC-2 a record with the key and a verifier run but no items is not reused", () => {
    const noItems = { run_id: "run-1", key: "K" } as unknown as NonNullable<GateRecord["verifier"]>;
    expect(reusableVerdict([gate({ verifier: noItems })], RUNS, STEPS, "specs", TARGET, "K")).toBeUndefined();
    expect(reusableVerdict([gate(), gate({ verifier: noItems })], RUNS, STEPS, "specs", TARGET, "K")).toBeUndefined();
  });
});
