import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { type Clock, createApi, type Handler } from "../../../src/api/api.ts";
import { SECURITY_HEADERS } from "../../../src/rules/responses.ts";
import type { Route } from "../../../src/rules/routes.ts";

const MARKER = "zebra-quartz";
const ORIGIN = "http://127.0.0.1:4000";
const NOW = "2026-12-23T10:00:00.000Z";
const PROBLEM_TYPE = "application/problem+json";
const PROJECT = { name: "project", in: "path", kind: "project", required: true } as const;

const ROUTES: readonly Route[] = [
  {
    name: "read",
    path: "/api/projects/:project/read/:record",
    inputs: [PROJECT, { name: "record", in: "path", kind: "record", required: true }, { name: "since", in: "query", kind: "since", required: false }],
    role: "user",
    scope: "project",
  },
  { name: "events", path: "/api/events", inputs: [], role: "user", scope: "each" },
  { name: "throws", path: "/api/throws", inputs: [], role: "user", scope: "each" },
  { name: "rejects", path: "/api/rejects", inputs: [], role: "user", scope: "each" },
  { name: "busy", path: "/api/busy", inputs: [], role: "user", scope: "each" },
  { name: "full", path: "/api/full", inputs: [], role: "user", scope: "each" },
  { name: "unhandled", path: "/api/unhandled", inputs: [], role: "user", scope: "each" },
];

/** What the handler of `read` uses of its request. */
interface Asked {
  readonly values: unknown;
  readonly caller: { readonly roles: unknown };
}

interface Answered {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  /** The log lines this request wrote. */
  readonly lines: readonly string[];
}

interface Bench {
  readonly get: (path: string, init?: RequestInit) => Promise<Answered>;
  readonly refuse: (method: string) => Promise<Answered>;
  readonly advance: (ms: number) => void;
}

/** The API on the test routes, for a caller with the role `user` on `alpha` only. */
function bench(): Bench {
  let steady = 0;
  let errors = 0;
  const lines: string[] = [];
  const clock: Clock = { now: () => new Date(NOW), steady: () => steady, after: () => () => undefined };
  const handlers = new Map<string, Handler>([
    [
      "read",
      ({ values, caller }: Asked) => {
        steady += 12;
        return Promise.resolve({ kind: "json", body: { values, roles: caller.roles } });
      },
    ],
    [
      "events",
      () => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("data: 1\n\n"));
            controller.close();
          },
        });
        return Promise.resolve({ kind: "stream", body });
      },
    ],
    [
      "throws",
      () => {
        throw new Error(MARKER);
      },
    ],
    ["rejects", () => Promise.reject(new Error(MARKER))],
    ["busy", () => Promise.resolve({ kind: "error", code: "COPY_BUSY" })],
    ["full", () => Promise.resolve({ kind: "error", code: "STREAM_LIMIT" })],
  ]);
  const api = createApi({
    routes: ROUTES,
    handlers,
    caller: () => ({ everywhere: null, roles: { alpha: "user" } }),
    clock,
    errorId: () => {
      errors += 1;
      return errors.toString(16).padStart(32, "0");
    },
    log: (line: string) => {
      lines.push(line);
    },
  });
  if (!api.ok) throw new Error(JSON.stringify(api.problems));

  async function answered(respond: () => Response | Promise<Response>): Promise<Answered> {
    const before = lines.length;
    const response = await respond();
    // Read before the body: the line of a stream is written when its response starts.
    const written = lines.slice(before);
    const text = await response.text();
    expect(lines.length, "a line written after the response").toBe(before + written.length);
    return { status: response.status, headers: response.headers, text, lines: written };
  }
  return {
    get: (path, init) => answered(() => api.handle(new Request(`${ORIGIN}${path}`, init))),
    refuse: (method) => answered(() => api.refuse("BODY_REFUSED", method)),
    advance: (ms) => {
      steady += ms;
    },
  };
}

type Fields = Readonly<Record<string, unknown>>;

/** The one log line of a request. */
function logged(answer: Answered): Fields {
  expect(answer.lines).toHaveLength(1);
  return JSON.parse(answer.lines[0] ?? "") as Fields;
}

/** What every response holds, whatever its status. */
function expectCommon(answer: Answered, label: string): void {
  for (const [name, value] of new Headers(SECURITY_HEADERS)) expect(answer.headers.get(name), `${label} ${name}`).toBe(value);
  expect([...answer.headers.keys()].filter((name) => name.startsWith("access-control-")), label).toEqual([]);
  expect(logged(answer), label).toMatchObject({ time: NOW, status: answer.status });
  expect(`${JSON.stringify([...answer.headers])}${answer.text}${answer.lines.join("")}`, label).not.toContain(MARKER);
}

/** The body of an error without its error id, which the log line must hold too. */
function errorOf(answer: Answered, label: string): Fields {
  expectCommon(answer, label);
  expect(answer.headers.get("Content-Type"), label).toBe(PROBLEM_TYPE);
  const { error_id: errorId, ...rest } = JSON.parse(answer.text) as Fields;
  expect(errorId, label).toMatch(/^[0-9a-f]{32}$/);
  expect(logged(answer)["error_id"], label).toBe(errorId);
  return rest;
}

describe("REQ-060/S-1 the handler", () => {
  it("REQ-060/S-1/AC-4 a good request gives the answer of its handler, the security headers and one log line", async () => {
    const { get } = bench();
    const read = await get("/api/projects/alpha/read/7?since=2026-12-01", { headers: { "Content-Length": "0", Origin: MARKER, Cookie: MARKER } });
    expect(read.status).toBe(200);
    expect(read.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(JSON.parse(read.text)).toEqual({ values: { project: "alpha", record: 7, since: "2026-12-01" }, roles: { alpha: "user" } });
    expectCommon(read, "read");
    expect(logged(read)).toEqual({ time: NOW, route: "read", method: "GET", status: 200, duration_ms: 12, error_id: null });

    const events = await get("/api/events");
    expect([events.status, events.headers.get("Content-Type"), events.text]).toEqual([200, "text/event-stream; charset=utf-8", "data: 1\n\n"]);
    expectCommon(events, "events");
    expect(logged(events)).toMatchObject({ route: "events", error_id: null });

    const unsound = createApi({
      routes: ROUTES,
      handlers: new Map<string, Handler>([["ghost", () => Promise.resolve({ kind: "json", body: null })]]),
      caller: () => ({ everywhere: "maintainer", roles: {} }),
      clock: { now: () => new Date(NOW), steady: () => 0, after: () => () => undefined },
      errorId: () => "0".repeat(32),
      log: () => undefined,
    });
    expect(unsound.ok ? [] : unsound.problems.map((problem: Problem) => problem.code)).toEqual(["ROUTE_UNDECLARED"]);
  });

  it("REQ-060/S-1/AC-4 every refusal has its status and code, and holds nothing internal nor sent by the client", async () => {
    const { get, refuse } = bench();
    const notFound = { type: "about:blank", title: "Not Found", status: 404, code: "NOT_FOUND" };
    const secrets = { headers: { Cookie: MARKER, Authorization: `Bearer ${MARKER}`, Origin: `https://${MARKER}.example.invalid` } };

    const unknown = await get(`/api/${MARKER}?${MARKER}=${MARKER}`, secrets);
    expect(errorOf(unknown, "unknown path")).toEqual(notFound);
    expect(logged(unknown)["route"]).toBeNull();
    for (const path of ["/api/unhandled", "/api/projects/beta/read/7"]) {
      const answer = await get(path);
      expect(answer.status, path).toBe(404);
      expect(errorOf(answer, path), path).toEqual(notFound);
      expect([...answer.headers.keys()], path).toEqual([...unknown.headers.keys()]);
    }

    for (const path of ["/api/events", "/api/nowhere"]) {
      const posted = await get(path, { method: "POST" });
      expect([posted.status, posted.headers.get("Allow")], path).toEqual([405, "GET"]);
      expect(errorOf(posted, path), path).toMatchObject({ code: "METHOD_NOT_ALLOWED" });
      expect(logged(posted), path).toMatchObject({ method: "POST" });
    }

    for (const headers of [{ "Content-Length": "1" }, { "Transfer-Encoding": "chunked" }]) {
      const label = JSON.stringify(headers);
      const answer = await get("/api/events", { headers });
      expect(answer.status, label).toBe(400);
      expect(errorOf(answer, label), label).toMatchObject({ code: "BODY_REFUSED" });
    }

    const invalid = await get(`/api/projects/alpha/read/7?${MARKER}=${MARKER}`, secrets);
    expect(invalid.status).toBe(400);
    expect(errorOf(invalid, "unknown query")).toMatchObject({ code: "INPUT_INVALID", input: null });
    expect(errorOf(await get("/api/projects/alpha/read/0"), "record 0")).toMatchObject({ code: "INPUT_INVALID", input: "record" });

    // A date may have any number of decimals: only the length of the URL tells these two apart.
    const start = "/api/projects/alpha/read/7?since=2026-12-01T00:00:00.";
    const ofLength = (length: number): string => `${start}${"0".repeat(length - ORIGIN.length - start.length - 1)}Z`;
    expect((await get(ofLength(2048))).status).toBe(200);
    const long = await get(ofLength(2049));
    expect(long.status).toBe(400);
    expect(errorOf(long, "long URL")).toMatchObject({ code: "INPUT_INVALID", input: null });

    for (const path of ["/api/throws", "/api/rejects"]) {
      const answer = await get(path);
      expect(errorOf(answer, path), path).toEqual({ type: "about:blank", title: "Internal Server Error", status: 500, code: "INTERNAL" });
      expect(answer.status, path).toBe(500);
    }
    for (const [path, status, code, wait] of [["/api/busy", 503, "COPY_BUSY", "1"], ["/api/full", 429, "STREAM_LIMIT", "60"]] as const) {
      const answer = await get(path);
      expect([answer.status, answer.headers.get("Retry-After")], path).toEqual([status, wait]);
      expect(errorOf(answer, path), path).toMatchObject({ code });
    }

    const refused = await refuse(MARKER);
    expect(refused.status).toBe(400);
    expect(errorOf(refused, "refuse")).toMatchObject({ code: "BODY_REFUSED" });
    expect(logged(refused)).toMatchObject({ route: null, method: "OTHER" });
  });

  it("REQ-060/S-1/AC-4 the 601st request of a minute is refused before anything else, until the oldest has left", async () => {
    const { get, advance } = bench();
    for (let index = 0; index < 600; index += 1) expect((await get("/api/events")).status, `request ${String(index + 1)}`).toBe(200);
    advance(20_000);
    for (const method of ["GET", "POST"]) {
      const limited = await get("/api/events", { method });
      expect([limited.status, limited.headers.get("Retry-After")], method).toEqual([429, "40"]);
      expect(errorOf(limited, method), method).toMatchObject({ code: "RATE_LIMITED" });
    }
    advance(40_000);
    expect((await get("/api/events")).status).toBe(200);
  });

  it("REQ-060/S-1/AC-4 a refusal counts as a request of the minute, and is itself limited", async () => {
    const { get, refuse, advance } = bench();
    for (let index = 0; index < 600; index += 1) expect((await refuse("GET")).status, `request ${String(index + 1)}`).toBe(400);
    for (const [label, answer] of [["refuse", await refuse("GET")], ["get", await get("/api/events")]] as const) {
      expect([answer.status, answer.headers.get("Retry-After")], label).toEqual([429, "60"]);
      expect(errorOf(answer, label), label).toMatchObject({ code: "RATE_LIMITED" });
    }
    advance(60_000);
    expect((await refuse("GET")).status).toBe(400);
  });
});
