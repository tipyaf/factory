import { targetKind } from "@factory/kernel/src/gate/required-items.ts";
import { isIsoDate } from "@factory/kernel/src/measure/report.ts";
import type { InputKind, Route, RouteInput } from "./routes.ts";

export type InputValue = string | number | { readonly at: string; readonly id: number } | { readonly epoch: string; readonly n: number };

export type Values = Readonly<Record<string, InputValue>>;

export type Parsed = { readonly ok: true; readonly values: Values } | { readonly ok: false; readonly input: string | null };

const GROUPS = ["request", "target", "agent", "step", "effort"];
const MAX_LIMIT = 200;

function matching(text: string, shape: RegExp): string | null {
  return shape.test(text) ? text : null;
}

function record(text: string): number | null {
  const value = /^[1-9]\d*$/.test(text) ? Number(text) : NaN;
  return Number.isSafeInteger(value) ? value : null;
}

function cursor(text: string): InputValue | null {
  const [at = "", after = "", ...more] = text.split("~");
  const id = record(after);
  if (more.length > 0 || id === null || Number.isNaN(Date.parse(at)) || new Date(at).toISOString() !== at) return null;
  return { at, id };
}

function eventId(text: string): InputValue | null {
  const [, epoch, n] = /^([0-9a-f]{32}):(0|[1-9]\d{0,14})$/.exec(text) ?? [];
  return epoch === undefined || n === undefined ? null : { epoch, n: Number(n) };
}

const READERS: Readonly<Record<InputKind, (text: string) => InputValue | null>> = {
  project: (text) => matching(text, /^[a-z0-9][a-z0-9-]{0,63}$/),
  request: (text) => (targetKind(text) === "request" ? text : null),
  target: (text) => (targetKind(text) === undefined ? null : text),
  story: (text) => matching(text, /^S-[1-9]\d*$/),
  record,
  limit: (text) => {
    const value = record(text);
    return value !== null && value <= MAX_LIMIT ? value : null;
  },
  cursor,
  group: (text) => (GROUPS.includes(text) ? text : null),
  agent: (text) => matching(text, /^[a-z][a-z0-9-]{0,39}$/),
  since: (text) => (isIsoDate(text) ? text : null),
  "event-id": eventId,
};

const DEFAULTS: Readonly<Partial<Record<InputKind, InputValue>>> = { limit: 50, group: "request" };

function sent(input: RouteInput, params: Readonly<Record<string, string>>, query: URLSearchParams, headers: Headers): readonly string[] {
  if (input.in === "query") return query.getAll(input.name);
  const value = input.in === "header" ? headers.get(input.name) : Object.hasOwn(params, input.name) ? params[input.name] : undefined;
  return value === null || value === undefined ? [] : [value];
}

/** A refusal names the declared input only: nothing the client sent is repeated. */
export function parseInputs(route: Route, params: Readonly<Record<string, string>>, query: URLSearchParams, headers: Headers): Parsed {
  const queried = new Set(route.inputs.filter((input) => input.in === "query").map((input) => input.name));
  if ([...query.keys()].some((name) => !queried.has(name))) return { ok: false, input: null };

  const values: [string, InputValue][] = [];
  for (const input of route.inputs) {
    const [text, ...more] = sent(input, params, query, headers);
    if (text === undefined) {
      if (input.required) return { ok: false, input: input.name };
      const fallback = DEFAULTS[input.kind];
      if (fallback !== undefined) values.push([input.name, fallback]);
      continue;
    }
    const value = more.length === 0 ? READERS[input.kind](text) : null;
    if (value === null) return { ok: false, input: input.name };
    values.push([input.name, value]);
  }
  return { ok: true, values: Object.fromEntries(values) };
}
