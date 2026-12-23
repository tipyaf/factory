import { mkdir, mkdtemp, readdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { egressServer, openEgress } from "../../../src/engine/egress-proxy.ts";

const HOST = "api.anthropic.com";
const RUN = "fx-0123456789ab-20261223t101112345z-89abcdef";
const PUBLIC = "93.184.215.14";
const TOKEN = "zz-token";
const CONNECT = `CONNECT ${HOST}:443 HTTP/1.1\r\nHost: evil.test:443\r\n\r\n`;
const WAIT = { timeout: 5000, interval: 5 };

/** One end of an in-memory connection, with the bytes it received and whether the other end closed it. */
interface End {
  readonly stream: Duplex;
  readonly text: () => string;
  readonly closed: () => boolean;
}

function end(stream: Duplex): End {
  let text = "";
  let closed = false;
  stream.on("data", (chunk: Buffer) => (text += chunk.toString("latin1")));
  for (const event of ["end", "close"]) stream.on(event, () => (closed = true));
  stream.on("error", () => (closed = true));
  return { stream, text: () => text, closed: () => closed };
}

interface Plan {
  /** What the lookup answers; null when the name does not resolve. */
  readonly addresses?: readonly string[] | null;
  readonly unwritable?: boolean;
  /** Every connection to a host fails. */
  readonly unreachable?: boolean;
}

interface Proxy {
  /** The lookups, the written lines (`line`) and the connections, in order. */
  readonly events: string[];
  readonly lines: string[];
  /** The far end of each connection the proxy opened. */
  readonly hosts: End[];
  /** Opens a connection to the proxy and sends `text` in one chunk. */
  readonly send: (text: string) => End;
}

/** The proxy over in-memory streams, with a log, a lookup and a connection to the host that record their calls. */
function proxy(plan: Plan = {}): Proxy {
  const [events, lines, hosts]: [string[], string[], End[]] = [[], [], []];
  const server = egressServer({
    run: RUN,
    allow: [{ host: HOST, port: 443 }],
    mask: (text: string) => text.replaceAll("zz-hidden", "masked"),
    write: async (line: string) => {
      // The line is there only after a while: what does not wait for it comes too early in `events`.
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (plan.unwritable === true) throw new Error("the log is full");
      lines.push(line);
      events.push("line");
    },
    lookup: (host: string) => {
      events.push(`lookup ${host}`);
      const addresses = plan.addresses === undefined ? [PUBLIC] : plan.addresses;
      return addresses === null ? Promise.reject(new Error("ENOTFOUND")) : Promise.resolve([...addresses]);
    },
    connect: (address: string, port: number) => {
      events.push(`connect ${address} ${String(port)}`);
      const [near, far] = duplexPair();
      hosts.push(end(far));
      // As a socket does, it tells later that it is open or that it failed.
      setImmediate(() => {
        if (plan.unreachable === true) near.destroy(new Error("ECONNREFUSED"));
        else for (const event of ["connect", "ready"]) near.emit(event);
      });
      return near;
    },
  });
  const send = (text: string): End => {
    const [client, side] = duplexPair();
    const opened = end(client);
    server.emit("connection", side);
    client.write(text, "latin1");
    return opened;
  };
  return { events, lines, hosts, send };
}

/** Waits for the refusal of a connection: its status, an answer with no body, and the end. */
async function expectRefused(client: End, status: number, label: string): Promise<void> {
  await vi.waitFor(() => {
    expect(client.closed(), label).toBe(true);
  }, WAIT);
  const start = `HTTP/1.1 ${String(status)} `;
  expect(client.text().slice(0, start.length), label).toBe(start);
  // One answer with no body, which Node may write as one empty chunk, and no second answer.
  const headersEnd = client.text().indexOf("\r\n\r\n");
  expect(headersEnd, label).toBeGreaterThan(0);
  const chunked = /^transfer-encoding: chunked\r$/im.test(client.text().slice(0, headersEnd + 2));
  expect(client.text().slice(headersEnd + 4), label).toBe(chunked ? "0\r\n\r\n" : "");
  client.stream.destroy();
}

/** The lines of the log without their time, which is only checked. */
function logged(lines: readonly string[]): unknown[] {
  return lines.map((line) => {
    const { at, ...rest } = JSON.parse(line) as Record<string, unknown>;
    expect(at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    return rest;
  });
}

function entry(reason: string | null, host: string | null = HOST): Record<string, unknown> {
  return { run: RUN, host, port: host === null ? null : 443, allowed: reason === null, reason };
}

describe("REQ-061/S-4 the proxy over in-memory streams", () => {
  it("REQ-061/S-4/AC-6 carries the bytes of an allowed CONNECT both ways, the early ones first, to the address it checked", async () => {
    const { events, lines, hosts, send } = proxy();
    const client = send(`${CONNECT}zz-early`);
    await vi.waitFor(() => {
      expect(hosts[0]?.text()).toBe("zz-early");
      expect(client.text()).toMatch(/^HTTP\/1\.1 200 [^\r\n]*\r\n(?:[^\r\n]+\r\n)*\r\n$/);
    }, WAIT);
    const answer = client.text();

    hosts[0]?.stream.write("zz-back");
    client.stream.write("zz-more");
    await vi.waitFor(() => {
      expect(client.text()).toBe(`${answer}zz-back`);
      expect(hosts[0]?.text()).toBe("zz-earlyzz-more");
    }, WAIT);

    // Nothing is opened towards the host before the line is in the log.
    expect(events).toEqual([`lookup ${HOST}`, "line", `connect ${PUBLIC} 443`]);
    expect(logged(lines)).toEqual([entry(null)]);
    client.stream.destroy();
    hosts[0]?.stream.destroy();
  });

  it("REQ-061/S-4/AC-6 canary: refuses and logs every other request, and an allowed one that cannot be logged", async () => {
    const cases: readonly (readonly [string, number, Record<string, unknown>, Plan?])[] = [
      [`${CONNECT}zz-early`, 403, entry("address"), { addresses: [PUBLIC, "10.0.0.1"] }],
      [`CONNECT zz-hidden.evil.test:443 HTTP/1.1\r\nHost: ${HOST}:443\r\n\r\n${CONNECT}`, 403, entry("host", "masked.evil.test")],
      [`CONNECT user:${TOKEN}@${HOST}:443 HTTP/1.1\r\nHost: ${HOST}:443\r\n\r\n`, 403, entry("malformed", null)],
      [`GET /${TOKEN} HTTP/1.1\r\nHost: ${HOST}:443\r\nAuthorization: ${TOKEN}\r\n\r\n`, 405, entry("method", null)],
      [`${TOKEN} is not HTTP\r\n\r\n`, 403, entry("malformed", null)],
    ];
    for (const [text, status, line, plan] of cases) {
      const { events, lines, send } = proxy(plan);
      await expectRefused(send(text), status, text);
      expect(logged(lines), text).toEqual([line]);
      expect(lines.join("\n")).not.toContain(TOKEN);
      expect(events, text).toEqual(plan === undefined ? ["line"] : [`lookup ${HOST}`, "line"]);
    }

    const full = proxy({ unwritable: true });
    await expectRefused(full.send(CONNECT), 403, "a log that cannot be written");
    expect(full.events.filter((item) => item.startsWith("connect"))).toEqual([]);
    expect(full.lines).toEqual([]);
  });

  it("REQ-061/S-4/AC-6 canary: a name with no address is refused, and a connection that fails gives a second line", async () => {
    for (const addresses of [null, []]) {
      const { events, lines, send } = proxy({ addresses });
      await expectRefused(send(CONNECT), 403, JSON.stringify(addresses));
      expect(logged(lines)).toEqual([entry("resolve")]);
      expect(events).toEqual([`lookup ${HOST}`, "line"]);
    }

    const { events, lines, send } = proxy({ unreachable: true });
    await expectRefused(send(CONNECT), 403, "a host that cannot be reached");
    await vi.waitFor(() => {
      expect(logged(lines)).toEqual([entry(null), entry("connect")]);
    }, WAIT);
    expect(events).toEqual([`lookup ${HOST}`, "line", `connect ${PUBLIC} 443`, "line"]);
  });
});

describe("REQ-061/S-4 the log folder of the main checkout", () => {
  it("REQ-061/S-4 canary: a log folder that is a link refuses the run, with no socket and nothing written behind the link", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "fx-egress-log-")));
    try {
      const [behind, folder] = [join(root, "behind"), join(root, "run")];
      for (const path of [behind, folder, join(root, ".fx")]) await mkdir(path, { mode: 0o700 });
      await symlink(behind, join(root, ".fx/egress"));
      const run = { name: RUN } as Parameters<typeof openEgress>[0]["run"];
      const opened = await openEgress({ folder, run, root, allow: [{ host: HOST, port: 443 }], mask: (text) => text });
      expect(opened).toMatchObject({ ok: false, problem: { code: "CONTAINER_PROXY" } });
      expect([await readdir(behind), await readdir(folder)]).toEqual([[], []]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
