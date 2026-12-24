/** The event stream and slow clients on a real socket (REQ-060/S-4 and S-5): by hand, as a command sandbox refuses the socket. */
import { once } from "node:events";
import { rmSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { apiServer } from "../../../src/api/server.ts";
import { commitToMain, core, makeHome, record, writeState } from "../../support/import-home.ts";
import { importedHome, openStream, startServer, stopServer, type Served } from "../../support/served.ts";

const BODY = "x".repeat(4 * 1024 * 1024);
const LIMIT_MS = 1000;

const homes: string[] = [];
let served: Served | null = null;

afterEach(async () => {
  if (served !== null) await stopServer(served, "SIGTERM");
  served = null;
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function lastId(text: string): string {
  return [...text.matchAll(/^id: (.+)$/gm)].at(-1)?.[1] ?? "";
}

describe("the event stream on the socket", () => {
  it("sends a client that comes back the events it missed, and a reset for a position of another copy", async () => {
    const { home, one } = await importedHome();
    homes.push(home);
    served = await startServer(home);
    const first = await openStream(served.socket);
    const seen = lastId(await first.until("event: ready\ndata: "));
    first.leave();
    await first.closed;

    writeState(one, "steps", [record("a"), record("b"), record("missed")]);
    commitToMain(one);
    expect((await core(home, ["import"])).status).toBe(0);

    const back = await openStream(served.socket, seen);
    const text = await back.until('"kind":"copy"');
    expect(text).not.toContain("event: ready");
    expect(text).not.toContain("event: reset");
    expect(text).toContain('"kind":"steps"');
    expect(text).toContain('"project":"alpha"');
    expect(text).not.toContain('"project":"beta"');
    back.leave();

    const other = await openStream(served.socket, `${"0".repeat(32)}:1`);
    expect(await other.until("event: reset\ndata: ")).not.toContain("event: change");
    other.leave();
  });
});

describe("a client of a long answer", () => {
  /** Asks for the long answer and reads it evenly over `duringMs`, or never when null, until the server closes; returns the bytes received. */
  async function receive(duringMs: number | null): Promise<{ readonly bytes: number; readonly ms: number }> {
    const home = makeHome();
    homes.push(home);
    const path = join(home, "t.sock");
    const server = apiServer({ handle: () => Promise.resolve(new Response(BODY)), refuse: () => new Response(null, { status: 400 }) });
    server.timeout = LIMIT_MS;
    server.listen(path);
    await once(server, "listening");
    const closed = new Promise<void>((resolve) => server.once("connection", (side) => side.once("close", () => { resolve(); })));
    const client = connect(path);
    client.on("error", () => undefined);
    const start = performance.now();
    client.write("GET / HTTP/1.1\r\nHost: t\r\nConnection: close\r\n\r\n");
    let bytes = 0;
    const take = (during: number): void => {
      while (bytes < (BODY.length * (performance.now() - start)) / during) {
        const chunk = client.read() as Buffer | null;
        if (chunk === null) return;
        bytes += chunk.length;
      }
    };
    const timer = duringMs === null ? undefined : setInterval(() => { take(duringMs); }, 2);
    await closed;
    const ms = performance.now() - start;
    clearInterval(timer);
    // What the server had handed to the system is still to be read.
    client.on("data", (chunk: Buffer) => { bytes += chunk.length; });
    if (!client.closed) await once(client, "close");
    server.close();
    return { bytes, ms };
  }

  it("is disconnected when it never reads, and gets all of it when it reads slowly for longer than the limit", async () => {
    const [never, slow] = await Promise.all([receive(null), receive(3 * LIMIT_MS)]);
    expect(never.bytes).toBeLessThan(BODY.length);
    expect(slow.bytes).toBeGreaterThan(BODY.length);
    // Node may take twice the limit to cut: a slow reader that lasts longer was kept for its progress.
    expect(slow.ms).toBeGreaterThan(2 * LIMIT_MS);
  });
});
