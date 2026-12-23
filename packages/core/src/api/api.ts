import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { parseInputs, type Values } from "../rules/inputs.ts";
import { declaresBody, isUrlTooLong, takeRequest } from "../rules/limits.ts";
import { API_ERRORS, ERROR_HEADERS, errorBody, type ErrorCode, logLine, SECURITY_HEADERS } from "../rules/responses.ts";
import { authorize, type Caller, matchRoute, type Route, routeProblems } from "../rules/routes.ts";

export interface Clock {
  readonly now: () => Date;
  /** Milliseconds that never go back. */
  readonly steady: () => number;
  /** Returns the cancel of the timer. */
  readonly after: (ms: number, run: () => void) => () => void;
}

export type Answer =
  | { readonly kind: "json"; readonly body: unknown }
  | { readonly kind: "stream"; readonly body: ReadableStream<Uint8Array> }
  | { readonly kind: "error"; readonly code: ErrorCode };

export type Handler = (request: { readonly values: Values; readonly caller: Caller }) => Promise<Answer>;

export interface ApiOptions {
  readonly routes: readonly Route[];
  readonly handlers: ReadonlyMap<string, Handler>;
  readonly caller: () => Caller;
  readonly clock: Clock;
  readonly errorId: () => string;
  readonly log: (line: string) => void;
}

export type Api =
  | {
      readonly ok: true;
      readonly handle: (request: Request) => Promise<Response>;
      readonly refuse: (code: ErrorCode, method: string) => Response;
    }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** What the log line and the response of one request take from it. */
interface Exchange {
  readonly method: string;
  readonly start: number;
  route: string | null;
}

export function createApi({ routes, handlers, caller, clock, errorId, log }: ApiOptions): Api {
  const problems = routeProblems(routes, [...handlers.keys()]);
  if (problems.length > 0) return { ok: false, problems };
  let times: readonly number[] = [];

  function respond(exchange: Exchange, status: number, body: string | ReadableStream<Uint8Array>, headers: Readonly<Record<string, string>>, id: string | null): Response {
    const response = new Response(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
    const duration_ms = Math.round(clock.steady() - exchange.start);
    log(logLine({ time: clock.now().toISOString(), route: exchange.route, method: exchange.method, status, duration_ms, error_id: id }));
    return response;
  }

  function fail(exchange: Exchange, code: ErrorCode, input: string | null = null, extra: Readonly<Record<string, string>> = {}): Response {
    const id = errorId();
    const headers = { "Content-Type": "application/problem+json", ...ERROR_HEADERS[code], ...extra };
    return respond(exchange, API_ERRORS[code], JSON.stringify(errorBody(code, id, input)), headers, id);
  }

  /** Counts the request; the refusal when it is over the limit. */
  function limited(exchange: Exchange): Response | null {
    const taken = takeRequest(times, exchange.start);
    times = taken.times;
    return taken.ok ? null : fail(exchange, "RATE_LIMITED", null, { "Retry-After": String(taken.retryAfter) });
  }

  async function answer(exchange: Exchange, request: Request): Promise<Response> {
    if (request.method !== "GET") return fail(exchange, "METHOD_NOT_ALLOWED");
    const url = new URL(request.url);
    const match = matchRoute(routes, url.pathname);
    exchange.route = match?.route.name ?? null;
    const handler = match === null ? undefined : handlers.get(match.route.name);
    if (match === null || handler === undefined) return fail(exchange, "NOT_FOUND");
    if (declaresBody(request.headers)) return fail(exchange, "BODY_REFUSED");
    if (isUrlTooLong(request.url)) return fail(exchange, "INPUT_INVALID");
    const parsed = parseInputs(match.route, match.params, url.searchParams, request.headers);
    if (!parsed.ok) return fail(exchange, "INPUT_INVALID", parsed.input);
    const who = caller();
    if (match.route.scope === "project" && !authorize(who, match.params["project"] ?? "", match.route.role)) {
      return fail(exchange, "NOT_FOUND");
    }
    const result = await handler({ values: parsed.values, caller: who });
    if (result.kind === "error") return fail(exchange, result.code);
    if (result.kind === "stream") return respond(exchange, 200, result.body, { "Content-Type": "text/event-stream; charset=utf-8" }, null);
    return respond(exchange, 200, JSON.stringify(result.body), { "Content-Type": "application/json; charset=utf-8" }, null);
  }

  return {
    ok: true,
    handle: async (request) => {
      const exchange: Exchange = { method: request.method, start: clock.steady(), route: null };
      try {
        return limited(exchange) ?? (await answer(exchange, request));
      } catch {
        // Nothing of the error reaches the response or the log.
        return fail(exchange, "INTERNAL");
      }
    },
    refuse: (code, method) => {
      const exchange: Exchange = { method, start: clock.steady(), route: null };
      return limited(exchange) ?? fail(exchange, code);
    },
  };
}
