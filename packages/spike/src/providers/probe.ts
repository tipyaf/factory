import { generateText, Output, streamText, tool } from "ai";
import type { LanguageModel } from "ai";
import { z } from "zod";
import type { ProbeResult, ScenarioResult } from "../compare/scenarios.ts";
import type { Usage } from "../compare/usage.ts";

type ProbeUsage = ProbeResult["usage"];

const PASS: ScenarioResult = { pass: true };

function fail(message: string): ScenarioResult {
  return { pass: false, message };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function engineResult(metadata: unknown): Record<string, unknown> | null {
  if (!isRecord(metadata)) return null;
  const entry = metadata["claude-code"];
  if (!isRecord(entry)) return null;
  const raw = entry["rawResult"] ?? entry["result"];
  return isRecord(raw) ? raw : null;
}

const EMPTY_USAGE: Usage = { input: null, cacheWrite: null, cacheRead: null, output: null };

async function toolCall(model: LanguageModel): Promise<{ result: ScenarioResult; usage: ProbeUsage }> {
  try {
    const response = await generateText({
      model,
      prompt: "Add 2 and 3 using the add tool.",
      tools: {
        add: tool({
          description: "Add two numbers",
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          execute: ({ a, b }) => a + b,
        }),
      },
    });
    const calls = response.steps.flatMap((step) => step.toolCalls);
    const ok =
      calls.length === 1 &&
      calls.every((call) => {
        const input: unknown = call.input;
        return call.toolName === "add" && isRecord(input) && input["a"] === 2 && input["b"] === 3;
      });
    const usage: ProbeUsage = {
      library: {
        input: response.steps[0]?.usage.inputTokenDetails.noCacheTokens ?? null,
        cacheWrite: response.steps[0]?.usage.inputTokenDetails.cacheWriteTokens ?? null,
        cacheRead: response.steps[0]?.usage.inputTokenDetails.cacheReadTokens ?? null,
        output: response.steps[0]?.usage.outputTokens ?? null,
      },
      engine: engineResult(response.steps[0]?.providerMetadata),
    };
    return { result: ok ? PASS : fail("no call of add with a 2 and b 3"), usage };
  } catch (error) {
    return { result: fail(messageOf(error)), usage: { library: EMPTY_USAGE, engine: null } };
  }
}

async function streaming(model: LanguageModel): Promise<ScenarioResult> {
  try {
    let streamError: unknown;
    const response = streamText({
      model,
      prompt: "Say hello in a few words.",
      onError: ({ error }) => {
        streamError = error;
      },
    });
    const chunks: string[] = [];
    for await (const chunk of response.textStream) chunks.push(chunk);
    if (streamError !== undefined) return fail(messageOf(streamError));
    if (chunks.length < 2) return fail(`${String(chunks.length)} text chunk(s) arrived, expected at least 2`);
    if (chunks.join("").length === 0) return fail("the streamed text is empty");
    return PASS;
  } catch (error) {
    return fail(messageOf(error));
  }
}

async function structuredOutput(model: LanguageModel): Promise<ScenarioResult> {
  try {
    const schema = z.object({ answer: z.number() });
    const response = await generateText({
      model,
      prompt: "What is 2 + 3? Answer with the object.",
      output: Output.object({ schema }),
    });
    return schema.safeParse(response.output).success ? PASS : fail("the object does not validate");
  } catch (error) {
    return fail(messageOf(error));
  }
}

export async function runProbe(model: LanguageModel): Promise<ProbeResult> {
  const [tool_, stream, object] = await Promise.all([toolCall(model), streaming(model), structuredOutput(model)]);
  return {
    toolCall: tool_.result,
    streaming: stream,
    structuredOutput: object,
    usage: tool_.usage,
  };
}
