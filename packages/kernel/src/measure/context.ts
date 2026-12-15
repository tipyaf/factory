type Json = Readonly<Record<string, unknown>>;

/** What the events of a run say about the size of its main chain's context (REQ-035/S-1). */
export interface ContextMeasure {
  readonly turns: number;
  readonly series: readonly number[];
  readonly peak: number;
  readonly peakTurn: number | null;
  readonly window: number | null;
  readonly drops: number;
  readonly compactEvents: number;
}

const SIZE_FIELDS = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"] as const;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function isMainTurn(event: Json, message: Json | undefined): boolean {
  if (event["type"] !== "assistant") return false;
  const parent = event["parent_tool_use_id"];
  if (parent !== undefined && parent !== null) return false;
  return message?.["model"] !== "<synthetic>";
}

/** The sizes of the main-chain messages, in order of first appearance. */
function turnSizes(events: readonly Json[]): number[] {
  const sizes: number[][] = [];
  const byId = new Map<string, number[]>();
  for (const event of events) {
    const message = isObject(event["message"]) ? event["message"] : undefined;
    if (!isMainTurn(event, message)) continue;
    const id = message?.["id"];
    let fields = typeof id === "string" ? byId.get(id) : undefined;
    if (fields === undefined) {
      fields = SIZE_FIELDS.map(() => 0);
      sizes.push(fields);
      if (typeof id === "string") byId.set(id, fields);
    }
    const usage = isObject(message?.["usage"]) ? message["usage"] : {};
    SIZE_FIELDS.forEach((field, index) => {
      fields[index] = Math.max(fields[index] ?? 0, count(usage[field]));
    });
  }
  return sizes.map((fields) => fields.reduce((sum, value) => sum + value, 0));
}

function readWindow(events: readonly Json[]): number | null {
  let window: number | null = null;
  for (const event of events) {
    if (event["type"] !== "result" || !isObject(event["modelUsage"])) continue;
    for (const entry of Object.values(event["modelUsage"])) {
      const value = isObject(entry) ? entry["contextWindow"] : undefined;
      if (typeof value === "number" && Number.isFinite(value) && (window === null || value > window)) window = value;
    }
  }
  return window;
}

/** Measures the context of a run from its stream-JSON events. Pure. */
export function measureContext(events: readonly Json[]): ContextMeasure {
  const series = turnSizes(events);
  const peak = series.reduce((largest, size) => Math.max(largest, size), 0);
  const drops = series.filter((size, index) => index > 0 && size * 10 < (series[index - 1] ?? 0) * 7).length;
  return {
    turns: series.length,
    series,
    peak,
    peakTurn: series.length === 0 ? null : series.indexOf(peak) + 1,
    window: readWindow(events),
    drops,
    compactEvents: events.filter((event) => event["type"] === "system" && event["subtype"] === "compact_boundary").length,
  };
}

/** The series itself when it has at most `limit` values, else every `step`-th value from the first. Pure. */
export function sampleSeries(series: readonly number[], limit: number): { series: readonly number[]; step: number } {
  if (series.length <= limit) return { series, step: 1 };
  const step = Math.ceil(series.length / limit);
  return { series: series.filter((_, index) => index % step === 0), step };
}
