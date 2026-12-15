import { describe, expect, it } from "vitest";
import { parseRunOutput, type Tokens } from "../../../src/measure/claude-code-output.ts";
import { feedEvent, graceMs, partialUsage, splitLines, withPartialUsage } from "../../../src/measure/context-live.ts";

type Json = Record<string, unknown>;

interface LiveState {
  readonly turn: number;
  readonly size: number;
  readonly safePoint: boolean;
}

const START = { turn: 0, size: 0, pending: [], safePoint: false };

function toolUse(id: string): Json {
  return { type: "tool_use", id, name: "Bash", input: { command: "ls" } };
}

function assistant(id: string, content: readonly Json[], usage: Json, extra: Json = {}): Json {
  return { type: "assistant", message: { id, model: "claude-opus-5-5", role: "assistant", content, usage }, parent_tool_use_id: null, ...extra };
}

function toolResult(id: string, parent: string | null = null): Json {
  return { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, parent_tool_use_id: parent };
}

function sized(size: number): Json {
  return { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: size - 1002, output_tokens: 10 };
}

/** The states after each event, from the start state. */
function states(events: readonly Json[]): LiveState[] {
  const seen: LiveState[] = [];
  let state: Parameters<typeof feedEvent>[0] = START;
  for (const event of events) {
    state = feedEvent(state, event);
    seen.push(state as LiveState);
  }
  return seen;
}

describe("REQ-035/S-4 live context of a run", () => {
  it("REQ-035/S-4/AC-1 lines are cut whole across chunks", () => {
    const first = splitLines("", '{"a":1}\n{"b"');
    const second = splitLines(first.rest, ':2}\r\n\n{"c":3}');
    expect(first.lines).toEqual(['{"a":1}']);
    expect(second.lines).toEqual(['{"b":2}']);
    expect(second.rest).toBe('{"c":3}');
    const lines: unknown[] = [...first.lines, ...second.lines, second.rest];
    for (const line of lines) expect(() => JSON.parse(String(line)) as unknown).not.toThrow();
  });

  it("REQ-035/S-4/AC-1 a chunk with no end of line gives no line and keeps it all as the rest", () => {
    const cut = splitLines('{"a"', ":1");
    expect(cut.lines).toEqual([]);
    expect(cut.rest).toBe('{"a":1');
  });

  it("REQ-035/S-4/AC-2 a safe point is a tool result with nothing pending", () => {
    const seen = states([
      assistant("m1", [toolUse("t1"), toolUse("t2")], sized(90000)),
      toolResult("t1"),
      toolResult("t2"),
      assistant("m2", [{ type: "text", text: "done" }], sized(91000)),
      toolResult("t9", "toolu_sub"),
    ]);
    expect(seen.map((state: LiveState) => state.safePoint)).toEqual([false, false, true, false, false]);
    expect(seen[0]?.size).toBe(90000);
    expect(seen[0]?.turn).toBe(1);
    expect(seen[4]).toEqual(seen[3]);
  });

  it("REQ-035/S-4/AC-2 a safe point can fall inside a message", () => {
    const seen = states([
      assistant("m3", [toolUse("t3")], sized(5000)),
      toolResult("t3"),
      assistant("m3", [toolUse("t4")], sized(5000)),
      toolResult("t4"),
    ]);
    expect(seen.map((state: LiveState) => state.safePoint)).toEqual([false, true, false, true]);
    expect(seen[3]?.turn).toBe(1);
  });

  it("REQ-035/S-4/AC-3 a stopped run has the tokens of its turns, any other run without a result keeps none", () => {
    const events: Json[] = [
      { type: "system", subtype: "init", model: "claude-opus-5-5", session_id: "s", claude_code_version: "2.1.307" },
      assistant("m1", [toolUse("t1")], {
        input_tokens: 2,
        cache_creation_input_tokens: 1000,
        cache_read_input_tokens: 0,
        cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1000 },
        output_tokens: 5,
      }),
      toolResult("t1"),
      assistant("m2", [{ type: "text", text: "a" }], {
        input_tokens: 2,
        cache_creation_input_tokens: 100,
        cache_read_input_tokens: 1000,
        cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 0 },
        output_tokens: 7,
      }),
      assistant("m2", [{ type: "text", text: "b" }], {
        input_tokens: 2,
        cache_creation_input_tokens: 100,
        cache_read_input_tokens: 1000,
        cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 0 },
        output_tokens: 40,
      }),
      {
        type: "assistant",
        message: { id: "m4", model: "<synthetic>", content: [], usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } },
        parent_tool_use_id: null,
      },
    ];
    const tokens: Tokens = { input: 4, cache_write_5m: 100, cache_write_1h: 1000, cache_read: 1000, output: 45 };
    expect(partialUsage(events)).toEqual({ "claude-opus-5-5": tokens });
    const output = parseRunOutput(events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    expect(output.status).toBe("incomplete");
    expect(output.problems.map((item) => item.code)).toEqual(["MEASURE_NO_RESULT"]);
    expect(output.costReported).toBeNull();
    expect(output.tokens).toEqual({ input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 });
    expect(withPartialUsage(output, events)).toEqual({ ...output, models: { "claude-opus-5-5": tokens }, tokens });
  });

  it("REQ-035/S-4/AC-9 the kill grace is read and bounded", () => {
    const values = [undefined, "abc", "2.5", "0", "200", "10000", "999999999"];
    expect(values.map((value) => graceMs(value) as unknown)).toEqual([10000, 10000, 10000, 100, 200, 10000, 60000]);
  });
});
