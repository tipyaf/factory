import { addTokens, NO_TOKENS, type RunOutput, type Tokens } from "./claude-code-output.ts";

type Json = Readonly<Record<string, unknown>>;

/** The context of a run being read event by event (REQ-035/S-4). */
export interface LiveState {
  readonly turn: number;
  readonly size: number;
  /** The `tool_use` IDs of the main chain with no result yet. */
  readonly pending: readonly string[];
  /** True when the last event is a main-chain tool result and no tool is running. */
  readonly safePoint: boolean;
  /** The message being read, and the largest value of each size field seen for it. */
  readonly lastId?: string;
  readonly fields?: readonly number[];
}

const SIZE_FIELDS = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"] as const;
const DEFAULT_GRACE_MS = 10000;
const MIN_GRACE_MS = 100;
const MAX_GRACE_MS = 60000;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Cuts `rest + chunk` at every line end: the complete lines and the unfinished end. Pure. */
export function splitLines(rest: string, chunk: string): { lines: string[]; rest: string } {
  const parts = (rest + chunk).split("\n");
  const unfinished = parts.pop() ?? "";
  return { lines: parts.map((part) => part.replace(/\r$/, "")).filter((part) => part !== ""), rest: unfinished };
}

function messageOf(event: Json): Json | undefined {
  return isObject(event["message"]) ? event["message"] : undefined;
}

function isMainChain(event: Json): boolean {
  const parent = event["parent_tool_use_id"];
  return parent === undefined || parent === null;
}

function blocks(message: Json | undefined, type: string): Json[] {
  const content = message?.["content"];
  return Array.isArray(content) ? content.filter((block): block is Json => isObject(block) && block["type"] === type) : [];
}

function ids(blocksOfType: readonly Json[], key: string): string[] {
  return blocksOfType.flatMap((block) => (typeof block[key] === "string" ? [block[key]] : []));
}

function feedAssistant(state: LiveState, message: Json | undefined): LiveState {
  const id = message?.["id"];
  const usage = isObject(message?.["usage"]) ? message["usage"] : {};
  const same = typeof id === "string" && id === state.lastId;
  const before = same ? (state.fields ?? []) : [];
  const fields = SIZE_FIELDS.map((field, index) => Math.max(before[index] ?? 0, count(usage[field])));
  return {
    turn: same ? state.turn : state.turn + 1,
    size: sum(fields),
    pending: [...state.pending, ...ids(blocks(message, "tool_use"), "id")],
    safePoint: false,
    ...(typeof id === "string" ? { lastId: id } : {}),
    fields,
  };
}

/** The next state of a live run after one event; subagent events change nothing. Pure. */
export function feedEvent(state: LiveState, event: Json): LiveState {
  if (!isMainChain(event)) return state;
  const message = messageOf(event);
  if (event["type"] === "assistant") return message?.["model"] === "<synthetic>" ? state : feedAssistant(state, message);
  if (event["type"] === "user") {
    const done = ids(blocks(message, "tool_result"), "tool_use_id");
    const pending = state.pending.filter((id) => !done.includes(id));
    return { ...state, pending, safePoint: done.length > 0 && pending.length === 0 };
  }
  return { ...state, safePoint: false };
}

/** The grace, in milliseconds, between the stop signal and the kill (`FX_CONTEXT_KILL_GRACE_MS`). Pure. */
export function graceMs(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value.trim())) return DEFAULT_GRACE_MS;
  return Math.min(MAX_GRACE_MS, Math.max(MIN_GRACE_MS, Number(value)));
}

interface Message {
  model: string;
  fields: number[];
  oneHour: number;
}

const USAGE_FIELDS = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"] as const;

function usageOf(message: Json): Json {
  return isObject(message["usage"]) ? message["usage"] : {};
}

function readMessages(events: readonly Json[]): Message[] {
  const byId = new Map<string, Message>();
  const all: Message[] = [];
  for (const event of events) {
    const message = messageOf(event);
    if (event["type"] !== "assistant" || message === undefined || typeof message["model"] !== "string" || message["model"] === "<synthetic>") continue;
    const id = message["id"];
    let entry = typeof id === "string" ? byId.get(id) : undefined;
    if (entry === undefined) {
      entry = { model: message["model"], fields: USAGE_FIELDS.map(() => 0), oneHour: 0 };
      all.push(entry);
      if (typeof id === "string") byId.set(id, entry);
    }
    const usage = usageOf(message);
    const target = entry;
    USAGE_FIELDS.forEach((field, index) => {
      target.fields[index] = Math.max(target.fields[index] ?? 0, count(usage[field]));
    });
    if (isObject(usage["cache_creation"])) target.oneHour = count(usage["cache_creation"]["ephemeral_1h_input_tokens"]);
  }
  return all;
}

function tokensOf(message: Message): Tokens {
  const [input = 0, writes = 0, read = 0, output = 0] = message.fields;
  const oneHour = Math.min(message.oneHour, writes);
  return { input, cache_write_5m: writes - oneHour, cache_write_1h: oneHour, cache_read: read, output };
}

/** The tokens of a run read from its assistant events, per model; messages with no usage are left out. Pure. */
export function partialUsage(events: readonly Json[]): Record<string, Tokens> {
  const models: Record<string, Tokens> = {};
  for (const message of readMessages(events)) {
    if (sum(message.fields) === 0) continue;
    models[message.model] = addTokens(models[message.model] ?? NO_TOKENS, tokensOf(message));
  }
  return models;
}

/** The output with the tokens of `partialUsage` instead of those of a missing result. Pure. */
export function withPartialUsage(output: RunOutput, events: readonly Json[]): RunOutput {
  const models = partialUsage(events);
  return { ...output, models, tokens: Object.values(models).reduce(addTokens, NO_TOKENS) };
}
