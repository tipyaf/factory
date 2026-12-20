import { chmod, lstat, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { connect, createServer, Socket, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installSandbox } from "../../../src/check/box-install.ts";
import { runInstall, startRegistryProxy } from "../../../src/loop/box-install.ts";
import type { CommandResult } from "../../../src/loop/sandboxed.ts";

// Person-written Linux host file of S-4 (AC-2, AC-5): these tests listen on a Unix socket, which the macOS check
// sandbox (Seatbelt, no network) refuses with EPERM, so they run in the `suite` job on Linux only.
const ALLOWED = "CONNECT registry.npmjs.org:443 HTTP/1.1\r\nHost: registry.npmjs.org:443\r\n\r\n";
const ESTABLISHED = "HTTP/1.1 200 Connection Established";
const ENV = {
  HOME: "/var/lib/factory-ci",
  PATH: "/usr/local/bin:/usr/bin:/bin",
  HTTPS_PROXY: "http://127.0.0.1:3128",
  HTTP_PROXY: "http://127.0.0.1:3128",
};

let folder = "";

interface Echo {
  readonly server: Server;
  readonly port: number;
  /** Connections seen, and connections closed. */
  readonly seen: () => number;
  readonly closed: () => number;
}

/** A loopback TCP echo server. */
async function echoServer(): Promise<Echo> {
  let seen = 0;
  let closed = 0;
  const server = createServer((socket) => {
    seen += 1;
    socket.on("error", () => undefined);
    socket.on("close", () => { closed += 1; });
    socket.on("data", (chunk) => { socket.write(chunk); });
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  return { server, port: address.port, seen: () => seen, closed: () => closed };
}

interface Client {
  readonly socket: Socket;
  readonly text: () => string;
  /** Resolves with what was read once it holds `part`; rejects after 5 s. */
  readonly waitFor: (part: string) => Promise<string>;
  /** Resolves once the connection has ended. */
  readonly ended: Promise<void>;
}

/** Connects to the proxy socket and sends `request`. */
function client(path: string, request: string | Buffer): Client {
  const socket = connect({ path });
  let text = "";
  const waiters: (() => void)[] = [];
  socket.on("error", () => undefined);
  socket.on("data", (chunk: Buffer) => {
    text += chunk.toString("latin1");
    for (const waiter of [...waiters]) waiter();
  });
  const ended = new Promise<void>((resolve) => { socket.on("close", () => { resolve(); }); });
  socket.write(request);
  const waitFor = (part: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`no ${JSON.stringify(part)} in ${JSON.stringify(text)}`)); }, 5000);
      const check = (): void => {
        if (!text.includes(part)) return;
        clearTimeout(timer);
        resolve(text);
      };
      waiters.push(check);
      check();
    });
  return { socket, text: () => text, waitFor, ended };
}

async function until(holds: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!holds() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
}

async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error(`${what} took more than ${String(ms)} ms`)); }, ms);
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly socketSeen: boolean;
}

/** runInstall's deps with a fake spawn that records its calls and whether the proxy socket existed while it ran. */
function fakeDeps(answer: () => Promise<CommandResult>, change: { readonly platform?: string; readonly pnpm?: string } = {}) {
  const calls: SpawnCall[] = [];
  const deps = {
    platform: change.platform ?? "linux",
    pnpm: change.pnpm ?? "/usr/local/bin/pnpm",
    home: "/var/lib/factory-ci",
    proxyDir: join(folder, "p"),
    connect: (host: string, port: number) => connect({ host, port }),
    spawn: async (command: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, timeoutMs: number): Promise<CommandResult> => {
      const socketSeen = await lstat(join(folder, "p", "registry.sock")).then((info) => info.isSocket(), () => false);
      calls.push({ command, args: [...args], cwd, env, timeoutMs, socketSeen });
      return answer();
    },
  };
  return { deps, calls };
}

async function expectGone(path: string): Promise<void> {
  await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
}

beforeEach(async () => {
  folder = await mkdtemp(join(await realpath(tmpdir()), "fx-bil-"));
});

afterEach(async () => {
  if (folder !== "") {
    await chmod(folder, 0o700);
    await rm(folder, { recursive: true, force: true });
  }
  folder = "";
});

describe.runIf(process.platform === "linux")("S-4 Linux host tests", () => {
  it("REQ-048/S-4/AC-2 tunnels only CONNECT registry.npmjs.org:443, refuses the rest, caps tunnels at 32 and closes clean", async () => {
    const echo = await echoServer();
    const calls: (readonly [string, number])[] = [];
    const path = join(folder, "registry.sock");
    const clients: Client[] = [];
    const proxy = await startRegistryProxy(path, (host: string, port: number) => {
      calls.push([host, port]);
      return connect({ host: "127.0.0.1", port: echo.port });
    });
    try {
      // (a) the allowed tunnel reaches E and echoes.
      const first = client(path, ALLOWED);
      clients.push(first);
      await first.waitFor(`${ESTABLISHED}\r\n\r\n`);
      first.socket.write("ping");
      expect(await first.waitFor(`${ESTABLISHED}\r\n\r\nping`)).toBe(`${ESTABLISHED}\r\n\r\nping`);
      expect(calls).toEqual([["registry.npmjs.org", 443]]);

      // (b) another host, an IP literal and a plain GET are refused without a connect call.
      for (const request of [
        "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n",
        "CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\n\r\n",
        "GET http://registry.npmjs.org/ HTTP/1.1\r\nHost: registry.npmjs.org\r\n\r\n",
      ]) {
        const refused = client(path, request);
        clients.push(refused);
        expect(await refused.waitFor("HTTP/1.1 403")).toMatch(/^HTTP\/1\.1 403/);
      }
      expect(calls).toHaveLength(1);

      // (c) 31 more tunnels open; the 33rd allowed request meets the cap.
      for (let index = 1; index <= 32; index += 1) {
        const more = client(path, ALLOWED);
        clients.push(more);
        if (index < 32) {
          expect(await more.waitFor(ESTABLISHED), `request ${String(index)}`).toMatch(/^HTTP\/1\.1 200 Connection Established/);
        } else {
          expect(await more.waitFor("HTTP/1.1 503")).toMatch(/^HTTP\/1\.1 503 Service Unavailable/);
        }
      }
      expect(calls).toHaveLength(32);
      expect(calls.every(([host, port]) => host === "registry.npmjs.org" && port === 443)).toBe(true);

      // (d) close() counts, closes every upstream connection and removes the socket file.
      expect(await proxy.close()).toEqual({ tunnels: 32, refused: 4 });
      await until(() => echo.closed() === echo.seen(), 2000);
      expect(echo.seen()).toBe(32);
      expect(echo.closed()).toBe(32);
      await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      for (const each of clients) each.socket.destroy();
      await new Promise<void>((resolve) => { echo.server.close(() => { resolve(); }); });
    }
  }, 60_000);

  it("REQ-048/S-4/AC-2 a client gone before the 200 answer raises no uncaught exception", async () => {
    const echo = await echoServer();
    const path = join(folder, "registry.sock");
    const uncaught: unknown[] = [];
    const record = (error: unknown): void => { uncaught.push(error); };
    process.on("uncaughtException", record);
    let upstreamConnected: () => void = () => undefined;
    const connected = new Promise<void>((resolve) => { upstreamConnected = resolve; });
    let upstream: Socket | undefined;
    try {
      const proxy = await startRegistryProxy(path, () => {
        const socket = new Socket();
        upstream = socket;
        socket.on("error", () => undefined);
        socket.once("connect", () => { upstreamConnected(); });
        setTimeout(() => { socket.connect({ host: "127.0.0.1", port: echo.port }); }, 300);
        return socket;
      });
      const gone = connect({ path });
      gone.on("error", () => undefined);
      await new Promise<void>((resolve) => { gone.write(ALLOWED, () => { resolve(); }); });
      gone.destroy();
      await within(connected, 5000, "the upstream connection");
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await proxy.close()).toEqual({ tunnels: 1, refused: 0 });
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", record);
      upstream?.destroy();
      await new Promise<void>((resolve) => { echo.server.close(() => { resolve(); }); });
    }
  }, 30_000);

  it("REQ-048/S-4/AC-2 refuses an upgrade with 403 and an unparseable request with 400, then ends each", async () => {
    const calls: (readonly [string, number])[] = [];
    const path = join(folder, "registry.sock");
    const proxy = await startRegistryProxy(path, (host: string, port: number) => {
      calls.push([host, port]);
      return new Socket();
    });
    const upgrade = client(path, "GET / HTTP/1.1\r\nHost: registry.npmjs.org\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    const garbage = client(path, Buffer.from("\x00\x01 garbage\r\n\r\n", "latin1"));
    try {
      await within(upgrade.ended, 5000, "the end of the upgrade connection");
      expect(upgrade.text()).toMatch(/^HTTP\/1\.1 403 Forbidden/);
      await within(garbage.ended, 5000, "the end of the unparseable connection");
      expect(garbage.text()).toMatch(/^HTTP\/1\.1 400 Bad Request/);
      expect(calls).toEqual([]);
      expect(await proxy.close()).toEqual({ tunnels: 0, refused: 2 });
    } finally {
      upgrade.socket.destroy();
      garbage.socket.destroy();
    }
  }, 30_000);

  it("REQ-048/S-4/AC-5 runs the exact install sandbox once behind the proxy and gives its code", async () => {
    const work = join(folder, "w");
    const store = join(folder, "s");
    const expected = installSandbox(
      { pnpm: "/usr/local/bin/pnpm", work, store, home: "/var/lib/factory-ci", socket: join(folder, "p", "registry.sock") },
      "linux",
    );
    if ("problems" in expected) throw new Error(JSON.stringify(expected.problems));

    const ok = fakeDeps(() => Promise.resolve({ code: 0, output: "x", timedOut: false }));
    expect(await runInstall(work, store, ok.deps)).toEqual({ code: 0, timedOut: false, tunnels: 0, refused: 0 });
    expect(ok.calls).toHaveLength(1);
    const call = ok.calls[0];
    expect(call?.command).toBe(expected.argv[0]);
    expect(call?.args).toEqual(expected.argv.slice(1));
    expect(call?.cwd).toBe(work);
    expect(call?.env).toEqual(ENV);
    expect(Object.keys(call?.env ?? {})).toEqual(["HOME", "PATH", "HTTPS_PROXY", "HTTP_PROXY"]);
    expect(call?.timeoutMs).toBe(600000);
    expect(call?.socketSeen).toBe(true);
    await expectGone(join(folder, "p"));

    const late = fakeDeps(() => Promise.resolve({ code: 1, output: "", timedOut: true }));
    expect(await runInstall(work, store, late.deps)).toEqual({ code: 1, timedOut: true, tunnels: 0, refused: 0 });
    expect(late.calls).toHaveLength(1);
    await expectGone(join(folder, "p"));
  });

  it("REQ-048/S-4/AC-5 passes a spawn throw on after it closes the proxy and removes its folder", async () => {
    const thrown = fakeDeps(() => Promise.reject(new Error("boom")));
    await expect(runInstall(join(folder, "w"), join(folder, "s"), thrown.deps)).rejects.toThrow("boom");
    expect(thrown.calls).toHaveLength(1);
    expect(thrown.calls[0]?.socketSeen).toBe(true);
    await expectGone(join(folder, "p"));
  });

  it("REQ-048/S-4/AC-5 refuses another platform or an unsafe pnpm before it makes or spawns anything", async () => {
    // The parent is read-only: a mkdir before the refusal would reject with EACCES instead of the problem code.
    await chmod(folder, 0o500);
    for (const [change, code] of [
      [{ platform: "darwin" }, "BOX_INSTALL_PLATFORM"],
      [{ pnpm: "pnpm" }, "BOX_INSTALL_INVALID"],
    ] as const) {
      const refused = fakeDeps(() => Promise.resolve({ code: 0, output: "", timedOut: false }), change);
      await expect(runInstall(join(folder, "w"), join(folder, "s"), refused.deps), code).rejects.toThrow(code);
      expect(refused.calls).toEqual([]);
      await expectGone(join(folder, "p"));
    }
  });
});
