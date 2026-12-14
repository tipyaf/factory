import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { measureContext, sampleSeries } from "../../../src/measure/context.ts";
import { buildRunRecord } from "../../../src/measure/record.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");

function fixtureLines(name: string): string[] {
  return readFileSync(join(FIXTURES, name), "utf8").split("\n").filter((line) => line.trim() !== "");
}

type Usage = Record<string, unknown>;

function assistant(id: string | undefined, usage: Usage | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const message: Record<string, unknown> = { model: "claude-opus-5-5", role: "assistant", content: [] };
  if (id !== undefined) message["id"] = id;
  if (usage !== undefined) message["usage"] = usage;
  return { type: "assistant", message, parent_tool_use_id: null, ...extra };
}

function sized(id: string, size: number): Record<string, unknown> {
  return assistant(id, { input_tokens: size, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
}

function usage(input: number, creation: number, read: number): Usage {
  return { input_tokens: input, cache_creation_input_tokens: creation, cache_read_input_tokens: read };
}

function result(modelUsage: Record<string, unknown>): Record<string, unknown> {
  return { type: "result", subtype: "success", is_error: false, modelUsage };
}

describe("REQ-035/S-1 context of a run", () => {
  it("REQ-035/S-1/AC-1 a turn is one main-chain message, counted once", () => {
    const events = [
      assistant("m1", usage(2, 100, 1000)),
      assistant("m1", usage(2, 100, 1000)),
      { type: "user", message: { role: "user", content: [] }, parent_tool_use_id: null },
      assistant("m2", usage(2, 50, 1100)),
      assistant("m3", { cache_read_input_tokens: 5000 }, { parent_tool_use_id: "toolu_x" }),
      { type: "system", subtype: "status" },
      { type: "assistant", message: { id: "m4", model: "<synthetic>", usage: usage(0, 0, 0) }, parent_tool_use_id: null },
    ];
    const context = measureContext(events);
    expect(context.turns).toBe(2);
    expect(context.series).toEqual([1102, 1152]);
    expect(context.peak).toBe(1152);
    expect(context.peakTurn).toBe(2);
    expect(context.drops).toBe(0);
  });

  it("REQ-035/S-1/AC-1 a message with no parent_tool_use_id key is on the main chain, a subagent's is not", () => {
    const main = { type: "assistant", message: { id: "a", model: "claude-opus-5-5", usage: usage(0, 0, 300) } };
    const sub = assistant("b", usage(0, 0, 9000), { parent_tool_use_id: "toolu_y" });
    const context = measureContext([main, sub]);
    expect(context.series).toEqual([300]);
    expect(context.peakTurn).toBe(1);
  });

  it("REQ-035/S-1/AC-2 the largest value of a message's events counts, a missing number counts 0", () => {
    const events = [
      assistant("m1", { output_tokens: 5, cache_read_input_tokens: 900 }),
      assistant("m1", { cache_read_input_tokens: 1000, cache_creation_input_tokens: 30 }),
      assistant("m2", { input_tokens: "7" }),
      assistant("m3", undefined),
    ];
    expect(measureContext(events).series).toEqual([1030, 0, 0]);
  });

  it("REQ-035/S-1/AC-2 an input with no assistant event has no turn", () => {
    const context = measureContext([{ type: "system", subtype: "init" }, { type: "user", message: { content: [] } }]);
    expect(context.turns).toBe(0);
    expect(context.series).toEqual([]);
    expect(context.peak).toBe(0);
    expect(context.peakTurn).toBeNull();
  });

  it("REQ-035/S-1/AC-2 an event with no string message.id is a turn of its own", () => {
    const events = [assistant(undefined, usage(0, 0, 10)), assistant(undefined, usage(0, 0, 20))];
    expect(measureContext(events).series).toEqual([10, 20]);
  });

  it("REQ-035/S-1/AC-3 the window is the largest contextWindow the result reports", () => {
    const turns = [sized("m1", 10)];
    const window = measureContext([...turns, result({ a: { contextWindow: 1000000 }, b: { contextWindow: 200000 } })]).window;
    expect(window).toBe(1000000);
  });

  it("REQ-035/S-1/AC-3 no result event, or no contextWindow in it, gives no window", () => {
    const turns = [sized("m1", 10)];
    expect(measureContext(turns).window).toBeNull();
    expect(measureContext([...turns, result({ a: { inputTokens: 3 }, b: {} })]).window).toBeNull();
  });

  it("REQ-035/S-1/AC-4 drops of more than 30 % and compaction events are counted", () => {
    const sizes = [100, 200, 300, 209, 209, 100];
    const events: Record<string, unknown>[] = sizes.map((size, index) => sized(`m${String(index)}`, size));
    events.splice(3, 0, { type: "system", subtype: "compact_boundary" });
    const context = measureContext(events);
    expect(context.series).toEqual(sizes);
    expect(context.drops).toBe(2);
    expect(context.compactEvents).toBe(1);
  });

  it("REQ-035/S-1/AC-4 a size of exactly 70 % of the previous is no drop", () => {
    const context = measureContext([sized("m1", 300), sized("m2", 210)]);
    expect(context.drops).toBe(0);
    expect(context.compactEvents).toBe(0);
  });

  it("REQ-035/S-1/AC-5 a series of at most the limit is kept as it is", () => {
    const short = Array.from({ length: 150 }, (_, index) => index);
    const full = Array.from({ length: 200 }, (_, index) => index);
    expect(sampleSeries(short, 200)).toEqual({ series: short, step: 1 });
    expect(sampleSeries(full, 200)).toEqual({ series: full, step: 1 });
    expect(short).toHaveLength(150);
    expect(full).toHaveLength(200);
  });

  it("REQ-035/S-1/AC-5 a longer series is sampled every step-th value from the first", () => {
    const long = Array.from({ length: 1000 }, (_, index) => index);
    const sampled = sampleSeries(long, 200);
    expect(sampled.step).toBe(5);
    expect(sampled.series).toHaveLength(200);
    expect(sampled.series).toEqual(Array.from({ length: 200 }, (_, index) => index * 5));
    expect(long).toEqual(Array.from({ length: 1000 }, (_, index) => index));
  });

  const INPUT = { target: "REQ-010/S-1", step: "green", agent: "developer", attempt: 1, rawRef: ".factory/state/raw/run-1.jsonl" };
  const RECORD_CONTEXT = { runId: "run-20261215T100000000Z-0000", at: "2026-12-15T10:00:00.000Z", level: "L0", cost: 0 };

  function record(lines: string[]) {
    const output = parseRunOutput(lines.join("\n"));
    return { output, record: buildRunRecord({ ...INPUT, output }, RECORD_CONTEXT).record };
  }

  it("REQ-035/S-1/AC-6 the run record carries the context, a run without a result too", () => {
    const [init = "", , resultLine = ""] = fixtureLines("success-2.1.307.jsonl");
    const three = [sized("m1", 100), sized("m2", 200), sized("m3", 150)].map((event) => JSON.stringify(event));
    const full = record([init, ...three, resultLine]);
    expect(full.record?.context).toEqual({
      window: 1000000,
      turns: 3,
      peak: 200,
      peak_turn: 2,
      drops: 0,
      compact_events: 0,
      series: [100, 200, 150],
      series_step: 1,
    });
    const cut = record([init, ...three.slice(0, 2)]);
    expect(cut.output.status).toBe("incomplete");
    expect(cut.output.context.turns).toBe(2);
    expect(cut.record?.status).toBe("incomplete");
    expect(cut.record?.context?.window).toBeNull();
    expect(cut.record?.context?.turns).toBe(2);
  });

  it("REQ-035/S-1/AC-6 a run with no main-chain turn has no context in its record", () => {
    const [init = "", , resultLine = ""] = fixtureLines("success-2.1.307.jsonl");
    const empty = record([init, resultLine]);
    expect(empty.record).toBeDefined();
    expect(empty.record).not.toHaveProperty("context");
    const synthetic = record(fixtureLines("usage-limit-2.1.307.jsonl"));
    expect(synthetic.record).toBeDefined();
    expect(synthetic.record).not.toHaveProperty("context");
  });
});
