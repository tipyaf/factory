import type { Server } from "node:http";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiServer } from "../../../src/api/server.ts";
import type { ErrorCode } from "../../../src/rules/responses.ts";
import { answerOf, connect, type MemoryConnection } from "../../support/memory-connection.ts";

type Handle = (request: Request) => Promise<Response>;

interface Bench {
  readonly server: Server;
  /** The requests that reached the handler. */
  readonly requests: readonly Request[];
  /** The code and the method of each refusal. */
  readonly refusals: readonly (readonly [string, string])[];
}

/** A body that gives the same block at each read, until the test ends it. */
interface FakeBody {
  readonly stream: ReadableStream<Uint8Array>;
  readonly reads: () => number;
  readonly cancelled: () => boolean;
  readonly end: () => void;
}

const BLOCK = "id: 1\n\n";
const EVENT_STREAM = "text/event-stream; charset=utf-8";
const ANSWER_BODY = '{"data":"é"}';

const connections: MemoryConnection[] = [];

function openBench(handle: Handle): Bench {
  const requests: Request[] = [];
  const refusals: (readonly [string, string])[] = [];
  const server = apiServer({
    handle: (request: Request) => {
      requests.push(request);
      return handle(request);
    },
    refuse: (code: ErrorCode, method: string) => {
      refusals.push([code, method]);
      return new Response(code, { status: 418, headers: { "X-Refused": method } });
    },
  });
  return { server, requests, refusals };
}

function open(server: Server, bytes: string, held = false): MemoryConnection {
  const connection = connect(server, bytes, { held });
  connections.push(connection);
  return connection;
}

/** The bytes of a request whose connection ends with its answer. */
function requestOf(line: string, headers: readonly string[] = ["Host: core.invalid"]): string {
  return [`${line} HTTP/1.1`, ...headers, "Connection: close", "", ""].join("\r\n");
}

async function until(what: string, holds: () => boolean): Promise<void> {
  await vi.waitFor(
    () => {
      expect(holds(), what).toBe(true);
    },
    { timeout: 5000, interval: 5 },
  );
}

/** Lets the server do all that it can do without the test. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await setImmediate();
}

function fakeBody(): FakeBody {
  let reads = 0;
  let cancelled = false;
  let end = (): void => undefined;
  // With no block kept ahead, each pull is a read of the server.
  const stream = new ReadableStream<Uint8Array>(
    {
      start: (controller) => {
        end = () => {
          controller.close();
        };
      },
      pull: (controller) => {
        reads += 1;
        // The second read waits, as that of an event stream with no news.
        if (reads === 1) controller.enqueue(Buffer.from(BLOCK));
      },
      cancel: () => {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return {
    stream,
    reads: () => reads,
    cancelled: () => cancelled,
    end: () => {
      end();
    },
  };
}

function streaming(body: FakeBody): Handle {
  return () => Promise.resolve(new Response(body.stream, { headers: { "Content-Type": EVENT_STREAM } }));
}

afterEach(() => {
  for (const connection of connections.splice(0)) connection.destroy();
});

describe("REQ-060/S-5 apiServer", () => {
  it("REQ-060/S-5/AC-3 requests reach the handler or its refusal, and Node writes no answer of its own", async () => {
    const { server, requests, refusals } = openBench(() =>
      Promise.resolve(new Response(ANSWER_BODY, { status: 203, headers: { "Content-Type": "application/json", "X-Frame-Options": "DENY" } })),
    );
    const host = "Host: core.invalid";
    const sent: readonly (readonly string[])[] = [[host, "Last-Event-ID: abc:1"], [], [host, "Expect: 100-continue"], [host, "Expect: a-miracle"]];
    for (const headers of sent) {
      const connection = open(server, requestOf("GET /api/runs?before=a%7E1\\", headers));
      await until(`an answer to ${JSON.stringify(headers)}`, () => connection.endedByServer());
      const answer = answerOf(connection);
      expect([answer.status, answer.body], headers.join()).toEqual([203, ANSWER_BODY]);
      expect([answer.headers.get("Content-Type"), answer.headers.get("X-Frame-Options")], headers.join()).toEqual(["application/json", "DENY"]);
    }
    expect(requests.map(({ method, url }) => [method, new URL(url).pathname, new URL(url).search])).toEqual(
      sent.map(() => ["GET", "/api/runs", "?before=a%7E1\\"]),
    );
    expect(requests[0]?.headers.get("Last-Event-ID")).toBe("abc:1");
    expect(refusals).toEqual([]);

    const refused = [
      { line: "GET http://other.invalid/api/runs", code: "INPUT_INVALID", method: "GET" },
      // The URL parser would fold these two into /api/runs.
      { line: "GET /api/x/%2e%2e/runs", code: "NOT_FOUND", method: "GET" },
      { line: "GET /api\\runs", code: "NOT_FOUND", method: "GET" },
      { line: "TRACE /api/runs", code: "METHOD_NOT_ALLOWED", method: "TRACE" },
      { line: "CONNECT /api/runs", code: "METHOD_NOT_ALLOWED", method: "CONNECT" },
    ];
    for (const { line, code, method } of refused) {
      const connection = open(server, requestOf(line));
      await until(`an answer to ${line}`, () => connection.endedByServer());
      expect(connection.text(), line).not.toBe("");
      const answer = answerOf(connection);
      expect([answer.status, answer.headers.get("X-Refused"), answer.body], line).toEqual([418, method, code]);
    }
    expect(refusals).toEqual(refused.map(({ code, method }) => [code, method]));

    const unparsable = open(server, "these bytes are no request\r\n\r\n");
    await until("the end of the unparsable connection", () => unparsable.destroyed);
    expect(unparsable.text()).toBe("");
    expect(requests).toHaveLength(sent.length);
    expect(refusals).toHaveLength(refused.length);
  });

  it("REQ-060/S-5/AC-3 a body is read one block at a time, and cancelled or cut when its client or its stream ends", async () => {
    const left = fakeBody();
    const leaving = open(openBench(streaming(left)).server, requestOf("GET /api/events"));
    await until("the first block", () => leaving.text().includes(BLOCK));
    expect(left.cancelled()).toBe(false);
    leaving.destroy();
    await until("the cancel of the body", left.cancelled);

    // An event stream with no news: its client must know that it is open before the first block.
    const silent = new ReadableStream<Uint8Array>();
    const waiting = open(
      openBench(() => Promise.resolve(new Response(silent, { headers: { "Content-Type": EVENT_STREAM } }))).server,
      requestOf("GET /api/events"),
    );
    await until("the headers of a stream with no block", () => waiting.text().includes("\r\n\r\n"));
    expect(waiting.text()).toMatch(/^HTTP\/1\.1 200 /);
    expect(waiting.text().toLowerCase()).toContain(`content-type: ${EVENT_STREAM}`);
    expect(waiting.endedByServer()).toBe(false);

    const ended = fakeBody();
    const stuck = open(openBench(streaming(ended)).server, requestOf("GET /api/events"), true);
    await until("the first read", () => ended.reads() > 0);
    await settle();
    expect([ended.reads(), stuck.destroyed]).toEqual([1, false]);
    ended.end();
    await until("the end of the stuck connection", () => stuck.destroyed);

    const block = "z".repeat(100_000);
    const whole = open(openBench(() => Promise.resolve(new Response(block, { headers: { "Content-Type": "application/json" } }))).server, requestOf("GET /api/runs"), true);
    await until("the first write", () => whole.text() !== "");
    await settle();
    expect(whole.endedByServer()).toBe(false);
    whole.release();
    await until("the end of the answer", () => whole.endedByServer());
    expect(answerOf(whole).body === block).toBe(true);
  });

  it("REQ-060/S-5/AC-3 the server has its limits, and a connection past the inactivity limit is not kept", async () => {
    const body = fakeBody();
    const { server } = openBench(streaming(body));
    expect([server.maxConnections, server.headersTimeout, server.requestTimeout, server.timeout]).toEqual([64, 10_000, 10_000, 60_000]);

    const stuck = open(server, requestOf("GET /api/events"), true);
    await until("the first read", () => body.reads() > 0);
    await settle();
    expect(stuck.destroyed).toBe(false);
    expect(server.listenerCount("timeout")).toBe(0);
    // What a socket says at the limit. Node destroys it unless a listener of the server, the request or the answer takes the event.
    stuck.emit("timeout");
    await until("the end of the inactive connection", () => stuck.destroyed);
  });
});
