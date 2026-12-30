import { readFile } from "node:fs/promises";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { measureContext, type ContextMeasure } from "./context.ts";

/** Token counts per category, as priced (REQ-005/S-2). */
export interface Tokens {
  readonly input: number;
  readonly cache_write_5m: number;
  readonly cache_write_1h: number;
  readonly cache_read: number;
  readonly output: number;
}

export type RunStatus = "success" | "error" | "incomplete";

/** Why a run did not succeed (REQ-025/S-2). */
export interface RunReason {
  readonly code: string;
  readonly message: string;
  /** The last text of the run when `message` is not all of it, until `withShownTexts` has scanned it. Not in the run record. */
  readonly whole?: string;
}

/** A call of a tool that failed or was refused. */
export interface FailedCall {
  readonly tool: string;
  /** For a write only, as the tool said it until `withShownTexts`: what a command printed is never kept, it may hold a secret. */
  readonly reason?: string;
}

/** What a run reported about one limit window of the subscription (REQ-072/S-2). */
export interface RateWindow {
  readonly window: string;
  readonly utilization: number | null;
  readonly resets_at: string | null;
}

export interface RunOutput {
  readonly status: RunStatus;
  readonly sessionId: string | undefined;
  readonly model: string | undefined;
  readonly engineVersion: string | undefined;
  readonly durationMs: number | null;
  readonly turns: number | null;
  readonly costReported: number | null;
  /** Run totals: the sums over models. */
  readonly tokens: Tokens;
  readonly models: Readonly<Record<string, Tokens>>;
  /** Set when the subscription's usage limit refused the run; `resetsAt` is an ISO time, or null when unknown (REQ-015/S-1). */
  readonly usageLimit: { readonly resetsAt: string | null } | null;
  /** The windows of the last event that names one, sorted by name; absent when there is none. */
  readonly rateLimit?: readonly RateWindow[];
  /** The context of the main chain, read from the events (REQ-035/S-1). */
  readonly context: ContextMeasure;
  /** `null` for a successful run. */
  readonly reason: RunReason | null;
  /** The last write that failed, else the last call that did; absent when none did. Not in the run record. */
  readonly failedCall?: FailedCall;
  readonly problems: readonly Problem[];
  readonly warnings: readonly Problem[];
}

const MESSAGE_LENGTH = 300;

export const NO_TOKENS: Tokens = { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 };

type Json = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** `null` when one event has no number: a part of a figure is not the figure. */
function sumOrNull(events: readonly Json[], field: string): number | null {
  return events.reduce<number | null>((sum, event) => {
    const value = numberOrNull(event[field]);
    return sum === null || value === null ? null : sum + value;
  }, 0);
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function addTokens(left: Tokens, right: Tokens): Tokens {
  return {
    input: left.input + right.input,
    cache_write_5m: left.cache_write_5m + right.cache_write_5m,
    cache_write_1h: left.cache_write_1h + right.cache_write_1h,
    cache_read: left.cache_read + right.cache_read,
    output: left.output + right.output,
  };
}

/** The share of cache writes made with the 1-hour duration, from the run's `usage.cache_creation`. */
function oneHourShare(result: Json): number {
  const usage = isObject(result["usage"]) ? result["usage"] : {};
  const split = isObject(usage["cache_creation"]) ? usage["cache_creation"] : {};
  const oneHour = count(split["ephemeral_1h_input_tokens"]);
  const total = oneHour + count(split["ephemeral_5m_input_tokens"]);
  return total === 0 ? 0 : oneHour / total;
}

function modelTokens(usage: Json, share: number): Tokens {
  const writes = count(usage["cacheCreationInputTokens"]);
  const oneHour = Math.round(writes * share);
  return {
    input: count(usage["inputTokens"]),
    cache_write_5m: writes - oneHour,
    cache_write_1h: oneHour,
    cache_read: count(usage["cacheReadInputTokens"]),
    output: count(usage["outputTokens"]),
  };
}

function perModel(result: Json): Record<string, Tokens> {
  const usage = isObject(result["modelUsage"]) ? result["modelUsage"] : {};
  const share = oneHourShare(result);
  const models: Record<string, Tokens> = {};
  for (const [model, entry] of Object.entries(usage)) {
    if (isObject(entry)) models[model] = modelTokens(entry, share);
  }
  return models;
}

function isoFromSeconds(value: unknown): string | null {
  const seconds = numberOrNull(value);
  if (seconds === null) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const WINDOW_NAME = /^[a-z][a-z0-9_]{0,63}$/;

function isWindowName(value: unknown): value is string {
  return typeof value === "string" && WINDOW_NAME.test(value);
}

function rateWindow(window: string, value: unknown): RateWindow {
  const fields = isObject(value) ? value : {};
  const used = numberOrNull(fields["utilization"]);
  return { window, utilization: used !== null && used >= 0 ? used : null, resets_at: isoFromSeconds(fields["resetsAt"]) };
}

function namedWindows(info: Json): RateWindow[] {
  const unified = isObject(info["unifiedWindows"]) ? info["unifiedWindows"] : {};
  const entries = Object.entries(unified).filter(([name]) => isWindowName(name));
  if (entries.length > 0) return entries.map(([name, value]) => rateWindow(name, value));
  const type = info["rateLimitType"];
  return isWindowName(type) ? [rateWindow(type, info)] : [];
}

function readRateLimit(events: readonly Json[], usageLimit: RunOutput["usageLimit"]): { rateLimit?: readonly RateWindow[] } {
  let windows: RateWindow[] = [];
  for (const event of events) {
    if (event["type"] !== "rate_limit_event" || !isObject(event["rate_limit_info"])) continue;
    const named = namedWindows(event["rate_limit_info"]);
    if (named.length > 0) windows = named;
  }
  if (windows.length === 0 && usageLimit !== null) windows = [{ window: "unnamed", utilization: null, resets_at: usageLimit.resetsAt }];
  if (windows.length === 0) return {};
  return { rateLimit: windows.sort((a, b) => (a.window < b.window ? -1 : 1)) };
}

/** Whether the events show a usage-limit refusal, and when the window resets. */
function readUsageLimit(events: readonly Json[]): { resetsAt: string | null } | null {
  const info = (event: Json): Json | undefined => (isObject(event["rate_limit_info"]) ? event["rate_limit_info"] : undefined);
  const rejected = events.filter((event) => event["type"] === "rate_limit_event" && info(event)?.["status"] === "rejected");
  const refused = rejected.length > 0 || events.some((event) => event["type"] === "result" && event["api_error"] === "usage_limit_reached");
  if (!refused) return null;
  const last = rejected.at(-1);
  const fromEvent = last === undefined ? null : isoFromSeconds(info(last)?.["resetsAt"]);
  if (fromEvent !== null) return { resetsAt: fromEvent };
  for (const event of events) {
    if (event["type"] !== "assistant" || !isObject(event["api_error_params"])) continue;
    const resetsAt = isoFromSeconds(info(event["api_error_params"])?.["resetsAt"]);
    if (resetsAt !== null) return { resetsAt };
  }
  return { resetsAt: null };
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function oneLine(value: string): string {
  const cut = value.replace(/\s+/g, " ").trim().slice(0, MESSAGE_LENGTH);
  return cut.isWellFormed() ? cut : cut.slice(0, -1);
}

const WRITERS: ReadonlySet<string> = new Set(["Write", "Edit"]);

/** The last call that failed. A write goes first: a search that finds nothing after it must not hide it. */
function readFailedCall(events: readonly Json[]): { failedCall?: FailedCall } {
  const tools = new Map<unknown, string>();
  const failed: FailedCall[] = [];
  for (const event of events) {
    const content = isObject(event["message"]) ? event["message"]["content"] : undefined;
    for (const block of Array.isArray(content) ? (content as unknown[]).filter(isObject) : []) {
      if (block["type"] === "tool_use") tools.set(block["id"], text(block["name"]) ?? "");
      if (block["type"] !== "tool_result" || block["is_error"] !== true) continue;
      const tool = tools.get(block["tool_use_id"]) ?? "unknown";
      if (!WRITERS.has(tool)) {
        failed.push({ tool });
        continue;
      }
      const given = block["content"];
      const said = Array.isArray(given) ? (given as unknown[]).filter(isObject).map((part) => text(part["text"]) ?? "").join(" ") : (text(given) ?? "");
      failed.push({ tool, reason: said.replace(/<\/?tool_use_error>/g, "") });
    }
  }
  const last = failed.findLast((call) => WRITERS.has(call.tool)) ?? failed.at(-1);
  return last === undefined ? {} : { failedCall: last };
}

/** The reason of a run that did not succeed: a stable code and a one-line message. Pure. */
export function deriveReason(
  status: RunStatus,
  result: Json | undefined,
  usageLimit: RunOutput["usageLimit"],
  problems: readonly Problem[],
): RunReason | null {
  if (status === "success") return null;
  const code =
    usageLimit !== null
      ? "usage_limit_reached"
      : status === "incomplete"
        ? "no_result"
        : (nonEmpty(result?.["api_error"]) ?? nonEmpty(result?.["terminal_reason"]) ?? "run_error");
  const whole = text(result?.["result"]) ?? "";
  const message = nonEmpty(oneLine(whole));
  if (message === undefined) return { code, message: problems[0]?.message ?? code };
  return message === whole ? { code, message } : { code, message, whole };
}

/** Reads the stream-JSON output of a headless Claude Code run, one event per line. */
export function parseRunOutput(output: string): RunOutput {
  const warnings: Problem[] = [];
  let init: Json | undefined;
  const results: Json[] = [];
  const events: Json[] = [];
  let lastLine = 1;
  output.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (line === "") return;
    const number = index + 1;
    lastLine = number;
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      warnings.push(problem("OUTPUT_LINE_INVALID", `line ${String(number)} is not JSON`, number));
      return;
    }
    if (!isObject(event)) {
      warnings.push(problem("OUTPUT_LINE_INVALID", `line ${String(number)} is not a JSON event`, number));
      return;
    }
    events.push(event);
    if (event["type"] === "system" && event["subtype"] === "init") init ??= event;
    if (event["type"] === "result") results.push(event);
  });
  const result = results.at(-1);

  const identity = {
    sessionId: text(init?.["session_id"]),
    model: text(init?.["model"]),
    engineVersion: text(init?.["claude_code_version"]),
  };
  const usageLimit = readUsageLimit(events);
  const limits = { ...readRateLimit(events, usageLimit), ...readFailedCall(events) };
  if (result === undefined) {
    const problems = [problem("MEASURE_NO_RESULT", "the output has no result event", lastLine)];
    return {
      status: "incomplete",
      ...identity,
      durationMs: null,
      turns: null,
      costReported: null,
      tokens: NO_TOKENS,
      models: {},
      usageLimit,
      ...limits,
      context: measureContext(events),
      reason: deriveReason("incomplete", undefined, usageLimit, problems),
      problems,
      warnings,
    };
  }
  const models = perModel(result);
  const status = result["is_error"] === true ? "error" : "success";
  return {
    status,
    ...identity,
    // Each result covers its own turn; cost and model usage cover the session so far.
    durationMs: sumOrNull(results, "duration_ms"),
    turns: sumOrNull(results, "num_turns"),
    costReported: numberOrNull(result["total_cost_usd"]),
    tokens: Object.values(models).reduce(addTokens, NO_TOKENS),
    models,
    usageLimit,
    ...limits,
    context: measureContext(events),
    reason: deriveReason(status, result, usageLimit, []),
    problems: [],
    warnings,
  };
}

/** Reads a run output file; see `parseRunOutput`. */
export async function readRunOutput(path: string): Promise<RunOutput> {
  return parseRunOutput(await readFile(path, "utf8"));
}
