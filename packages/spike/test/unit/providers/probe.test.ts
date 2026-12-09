import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { runProbe } from "../../../src/providers/probe.ts";

type CallOptions = Parameters<MockLanguageModelV4["doGenerate"]>[0];
type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type StreamPart = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer Part> ? Part : never;

const usage = {
  inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 9, text: 9, reasoning: undefined },
};

interface Script {
  addInput: { a: unknown; b: unknown };
  chunks: string[];
  object: string;
  generateThrows?: string;
  streamThrows?: string;
}

const goodScript: Script = { addInput: { a: 2, b: 3 }, chunks: ["Hello", " world"], object: '{"answer":5}' };

function generate(script: Script, options: CallOptions): GenerateResult {
  const hasTools = options.tools !== undefined && options.tools.length > 0;
  const answeredTool = options.prompt.some((message) => message.role === "tool");
  if (hasTools && script.generateThrows !== undefined) throw new Error(script.generateThrows);
  if (hasTools && !answeredTool) {
    return {
      content: [{ type: "tool-call", toolCallId: "call-1", toolName: "add", input: JSON.stringify(script.addInput) }],
      finishReason: { unified: "tool-calls", raw: "tool_use" },
      usage,
      warnings: [],
    };
  }
  if (hasTools) {
    return { content: [{ type: "text", text: "5" }], finishReason: { unified: "stop", raw: "end_turn" }, usage, warnings: [] };
  }
  return {
    content: [{ type: "text", text: script.object }],
    finishReason: { unified: "stop", raw: "end_turn" },
    usage,
    warnings: [],
  };
}

function mockModel(script: Script): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: (options) => Promise.resolve(generate(script, options)),
    doStream: () => {
      if (script.streamThrows !== undefined) return Promise.reject(new Error(script.streamThrows));
      const chunks: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        ...script.chunks.map((delta): StreamPart => ({ type: "text-delta", id: "t1", delta })),
        { type: "text-end", id: "t1" },
        { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage },
      ];
      return Promise.resolve({ stream: simulateReadableStream({ chunks }) });
    },
  });
}

describe("runProbe", () => {
  it("REQ-013/S-3/AC-2 passes the three functional scenarios and reports the tool call's usage", async () => {
    const result = await runProbe(mockModel(goodScript));
    expect(result.toolCall.pass).toBe(true);
    expect(result.streaming.pass).toBe(true);
    expect(result.structuredOutput.pass).toBe(true);
    expect(result.usage.library.input).toBe(12);
    expect(result.usage.library.output).toBe(9);
    expect(result.usage.engine).toBeNull();
  });

  it("REQ-013/S-3/AC-2 fails each functional scenario whose answer is wrong", async () => {
    const result = await runProbe(
      mockModel({ addInput: { a: 2, b: 4 }, chunks: ["Hello world"], object: '{"answer":"five"}' }),
    );
    expect(result.toolCall.pass).toBe(false);
    expect(result.streaming.pass).toBe(false);
    expect(result.structuredOutput.pass).toBe(false);
  });

  it("REQ-013/S-3/AC-3 fails a throwing streaming scenario with its message and runs the others", async () => {
    const result = await runProbe(mockModel({ ...goodScript, streamThrows: "boom" }));
    expect(result.streaming).toMatchObject({ pass: false, message: "boom" });
    expect(result.toolCall.pass).toBe(true);
    expect(result.structuredOutput.pass).toBe(true);
    expect(result.usage.library.input).toBe(12);
    expect(result.usage.library.output).toBe(9);
  });

  it("REQ-013/S-3/AC-3 fails a throwing tool call scenario with its message and runs the others", async () => {
    const result = await runProbe(mockModel({ ...goodScript, generateThrows: "boom" }));
    expect(result.toolCall).toMatchObject({ pass: false, message: "boom" });
    expect(result.streaming.pass).toBe(true);
    expect(result.structuredOutput.pass).toBe(true);
  });
});
