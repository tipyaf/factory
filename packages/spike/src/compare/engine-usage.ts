import type { Usage } from "./usage.ts";

export type EngineUsageProblem = {
  code: "ENGINE_ERROR" | "USAGE_UNREADABLE";
  message: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function readEngineUsage(result: Record<string, unknown>): Usage | EngineUsageProblem {
  if (result["is_error"] === true) {
    const text = result["result"];
    return { code: "ENGINE_ERROR", message: typeof text === "string" ? text : "the engine reported an error" };
  }
  const usage = result["usage"];
  if (!isRecord(usage)) return { code: "USAGE_UNREADABLE", message: "the engine result has no usage" };
  const input = usage["input_tokens"];
  const output = usage["output_tokens"];
  if (!isCount(input) || !isCount(output)) {
    return { code: "USAGE_UNREADABLE", message: "the engine usage lacks input_tokens or output_tokens" };
  }
  const cacheWrite = usage["cache_creation_input_tokens"];
  const cacheRead = usage["cache_read_input_tokens"];
  if ((cacheWrite !== undefined && !isCount(cacheWrite)) || (cacheRead !== undefined && !isCount(cacheRead))) {
    return { code: "USAGE_UNREADABLE", message: "the engine usage has a cache count that is not a number" };
  }
  return {
    input,
    cacheWrite: cacheWrite ?? 0,
    cacheRead: cacheRead ?? 0,
    output,
  };
}
