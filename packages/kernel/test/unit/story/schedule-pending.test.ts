import { describe, expect, it } from "vitest";
import type { GateRecord } from "../../../src/state/records.ts";
import { standing, type Facts, type GateFact, type Standing } from "../../../src/story/schedule.ts";
import { askedStages, specsPending } from "../../../src/story/stage-question.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const REQ = "REQ-010";
const ASK = { request: REQ, stage: "specs", argv: ["spec", "write", REQ, "--ask"], exclusive: false };
const QUESTION = { kind: "human", what: "question" };

const none: GateFact = { state: "none", changed: [] };
const passing: GateFact = { state: "passing", changed: [] };
const failed: GateFact = { state: "failed", changed: [] };

/** A time of the same day, `minute` minutes after 10:00. */
function at(minute: number): string {
  return new Date(Date.UTC(2026, 11, 19, 10, minute)).toISOString();
}

function step(name: "spec_written" | "spec_gated", result: "pass" | "fail", minute: number, target = REQ): StepRecord {
  return { at: at(minute), level: "L0", target, step: name, result };
}

function amendment(minute: number, target = REQ) {
  return { at: at(minute), level: "L0", target, by: "Ada", reason: "Ada changed the story", files: [] };
}

function gate(result: "pass" | "fail", minute: number, target = REQ): GateRecord {
  return { at: at(minute), level: "L0", stage: "specs", target, result, problems: [], fingerprints: {}, overridden: false };
}

type Question = Readonly<Record<string, unknown>>;

function question(minute: number, extra: Question = {}): Question {
  return { record: "question", at: at(minute), level: "L0", id: "Q-1", target: REQ, agent: "kernel", stage: "specs", topic: "correction", question: "What now?", recommended: "Say it.", ...extra };
}

function answer(minute: number): Question {
  return { record: "answer", at: at(minute), level: "L0", id: "Q-1", by: "Ada", text: "Round down." };
}

/** What the records of a request say, and the state of its gates. */
interface Evidence {
  readonly steps?: readonly StepRecord[];
  readonly amendments?: readonly ReturnType<typeof amendment>[];
  readonly questions?: readonly Question[];
  /** The gate of S-1 and of the request; no story without it. */
  readonly story?: GateFact;
  readonly request?: GateFact;
  readonly mainMoved?: boolean;
}

/** The standing of a request that is past its architecture stage. */
function standingOf({ steps = [], amendments = [], questions = [], story, request = none, mainMoved = false }: Evidence): Standing {
  const facts: Facts = {
    gates: { design: passing, breakdown: passing, architecture: passing, specs: request, acceptance: none },
    designValidated: true,
    outputs: { dossier: true, breakdown: true, architecture: true, specsChecklist: story !== undefined },
    stories: story === undefined ? [] : [{ id: "S-1", gate: story, landed: false }],
    prOpened: false,
    mainMoved,
  };
  const records = { specsPending: specsPending(steps, amendments, REQ), asked: askedStages(questions, [], amendments, REQ) };
  return standing(REQ, { ...facts, ...records });
}

const WRITTEN = [step("spec_written", "pass", 1)];

describe("REQ-076/S-4 the standing of pending specs", () => {
  it("REQ-076/S-4/AC-2 a question waits, pending specs run the writer's command, and a person's specs wait as before", () => {
    const asked = standingOf({ steps: [step("spec_written", "fail", 1)], questions: [question(2)] });
    expect(asked.current).toBe("specs");
    expect(asked.unit).toBeNull();
    expect(asked.wait).toEqual(QUESTION);

    const pending: readonly [string, Evidence][] = [
      ["every gate passes", { story: passing, request: passing }],
      ["a refused story", { story: failed }],
    ];
    for (const [name, evidence] of pending) {
      const result = standingOf({ steps: WRITTEN, ...evidence });
      expect(result.states.specs, name).not.toBe("done");
      expect(result.unit, name).toEqual(ASK);
      expect(result.wait, name).toBeNull();
    }

    const persons: readonly [string, Evidence][] = [
      ["no spec_written step", {}],
      ["amended after the writer's run", { steps: WRITTEN, amendments: [amendment(2)] }],
    ];
    for (const [name, evidence] of persons) {
      const result = standingOf({ story: failed, ...evidence });
      expect(result.unit, name).toBeNull();
      expect(result.wait, name).toEqual({ kind: "failed", stage: "specs", target: "REQ-010/S-1" });
    }
  });

  it("REQ-076/S-4/AC-2 a question holds a refused stage, one of another stage does not, and main is taken first", () => {
    expect(standingOf({ steps: WRITTEN, story: failed, questions: [question(2)] })).toMatchObject({ unit: null, wait: QUESTION });
    expect(standingOf({ story: failed, questions: [question(2)] })).toMatchObject({ unit: null, wait: QUESTION });
    expect(standingOf({ steps: WRITTEN, story: failed, questions: [question(2, { stage: "breakdown" })] }).unit).toEqual(ASK);
    expect(standingOf({ steps: WRITTEN, story: failed, mainMoved: true }).unit?.argv).toEqual(["request", "sync", REQ]);
  });

  it("REQ-076/S-4/AC-2 what follows the writer's run ends the pending state, and what follows a question ends its wait", () => {
    const failedRun = step("spec_written", "fail", 1);
    const pending: readonly [string, boolean, readonly StepRecord[], readonly ReturnType<typeof amendment>[]][] = [
      ["no run of the writer", false, [], []],
      ["a failed run only", true, [failedRun], []],
      ["a failed run, then an amendment", false, [failedRun, step("spec_written", "fail", 3)], [amendment(2)]],
      ["an amendment between a failed run and a passing one", true, [failedRun, step("spec_written", "pass", 3)], [amendment(2)]],
      ["an amendment before the run", true, WRITTEN, [amendment(0)]],
      ["an amendment of one story", false, WRITTEN, [amendment(2, "REQ-010/S-1")]],
      ["an amendment of another request", true, WRITTEN, [amendment(2, "REQ-0100")]],
      ["a refused gate", true, [...WRITTEN, step("spec_gated", "fail", 2)], []],
      ["a passing gate", false, [...WRITTEN, step("spec_gated", "pass", 2)], []],
      ["a run of another request", false, [step("spec_written", "pass", 1, "REQ-0100")], []],
    ];
    for (const [name, expected, steps, amendments] of pending) expect.soft(specsPending(steps, amendments, REQ), name).toBe(expected);

    const OPEN = [question(2)];
    const waits: readonly [string, readonly string[], readonly Question[], readonly GateRecord[], readonly ReturnType<typeof amendment>[]][] = [
      ["unanswered", ["specs"], OPEN, [], []],
      ["answered", [], [...OPEN, answer(3)], [], []],
      ["the stage passed after it", [], OPEN, [gate("pass", 3)], []],
      ["the stage passed before it", ["specs"], OPEN, [gate("pass", 1)], []],
      ["the stage was refused after it", ["specs"], OPEN, [gate("fail", 3)], []],
      ["one story passed after it", ["specs"], OPEN, [gate("pass", 3, "REQ-010/S-1")], []],
      ["amended after it", [], OPEN, [], [amendment(3)]],
      ["amended before it", ["specs"], OPEN, [], [amendment(1)]],
      ["of another request", [], [question(2, { target: "REQ-0100" })], [], []],
      ["of no stage", [], [question(2, { stage: undefined, blocks: "design" })], [], []],
    ];
    for (const [name, expected, questions, gates, amendments] of waits) expect.soft(askedStages(questions, gates, amendments, REQ), name).toEqual(expected);
  });
});
