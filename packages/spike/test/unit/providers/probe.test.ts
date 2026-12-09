import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { runProbe } from "../../../src/providers/probe.ts";

type CallOptions = Parameters<MockLanguageModelV4["doGenerate"]>[0];
type GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type StreamPart = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer Part> ? Part : never;

type ModelUsage = GenerateResult["usage"];
type ProviderMetadata = GenerateResult["providerMetadata"];

const plainUsage: ModelUsage = {
  inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 9, text: 9, reasoning: undefined },
};

const cachedUsage: ModelUsage = {
  inputTokens: { total: 352, noCache: 12, cacheRead: 40, cacheWrite: 300 },
  outputTokens: { total: 9, text: 9, reasoning: undefined },
};

const engineResult = {
  type: "result",
  is_error: false,
  result: "5",
  usage: { input_tokens: 12, cache_creation_input_tokens: 300, cache_read_input_tokens: 40, output_tokens: 9 },
};

interface Script {
  addInputs: string[];
  chunks: string[];
  object: string;
  generateThrows?: string;
  streamThrows?: string;
  usage?: ModelUsage;
  providerMetadata?: ProviderMetadata;
}

const goodScript: Script = { addInputs: ['{"a":2,"b":3}'], chunks: ["Hello", " world"], object: '{"answer":5}' };

function generate(script: Script, options: CallOptions): GenerateResult {
  const usage = script.usage ?? plainUsage;
  const hasTools = options.tools !== undefined && options.tools.length > 0;
  const answeredTool = options.prompt.some((message) => message.role === "tool");
  if (hasTools && script.generateThrows !== undefined) throw new Error(script.generateThrows);
  if (hasTools && !answeredTool) {
    return {
      content: script.addInputs.map((input, index) => ({
        type: "tool-call" as const,
        toolCallId: `call-${String(index + 1)}`,
        toolName: "add",
        input,
      })),
      finishReason: { unified: "tool-calls", raw: "tool_use" },
      usage,
      ...(script.providerMetadata !== undefined && { providerMetadata: script.providerMetadata }),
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
        { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: plainUsage },
      ];
      return Promise.resolve({ stream: simulateReadableStream({ chunks }) });
    },
  });
}

describe("runProbe", () => {
  it("REQ-013/S-3/AC-2 passes the three functional scenarios and reports the tool call's usage", async () => {
    const result = await runProbe(
      mockModel({ ...goodScript, usage: cachedUsage, providerMetadata: { "claude-code": { rawResult: engineResult } } }),
    );
    expect(result.toolCall.pass).toBe(true);
    expect(result.streaming.pass).toBe(true);
    expect(result.structuredOutput.pass).toBe(true);
    expect(result.usage.library).toEqual({ input: 12, cacheWrite: 300, cacheRead: 40, output: 9 });
    expect(result.usage.engine).toEqual(engineResult);
  });

  it("REQ-013/S-3/AC-2 fails each functional scenario whose answer is wrong", async () => {
    const result = await runProbe(
      mockModel({ addInputs: ['{"a":2,"b":3}', '{"a":7,"b":8}'], chunks: ["Hello world"], object: '{"answer":"five"}' }),
    );
    expect(result.toolCall.pass).toBe(false);
    expect(result.streaming.pass).toBe(false);
    expect(result.structuredOutput.pass).toBe(false);
  });

  it("REQ-013/S-3/AC-2 fails the tool call scenario on a null add input and keeps the call's usage", async () => {
    const result = await runProbe(mockModel({ ...goodScript, addInputs: ["null"] }));
    expect(result.toolCall.pass).toBe(false);
    expect(result.usage.library.input).toBe(12);
    expect(result.usage.library.output).toBe(9);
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
