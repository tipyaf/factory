import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { createConnection, createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { egressServer, openEgress } from "../../../src/engine/egress-proxy.ts";
import { execute } from "../../../src/engine/process.ts";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Parent and process group of a live process, from the machine's own process table. */
function row(pid: number): { ppid: number; pgid: number } {
  const [ppid, pgid] = execFileSync("/bin/ps", ["-o", "ppid=,pgid=", "-p", String(pid)], { encoding: "utf8" }).trim().split(/\s+/).map(Number);
  return { ppid: ppid ?? 0, pgid: pgid ?? 0 };
}

/**
 * An engine that leaves two processes behind: `child` leads a group of its own, and `orphan` stays in the group of `fx` and loses
 * its parent after 12 seconds, once the kernel's reading of the process table at 10 seconds has seen it.
 */
function engine(dir: string): string {
  const parent = `echo $$ > "${dir}/parent"; /bin/sleep 120 & echo $! > "${dir}/orphan"; exec /bin/sleep 12`;
  return [
    'const { spawn } = require("node:child_process");',
    'const child = spawn("/bin/sleep", ["120"], { detached: true, stdio: "ignore" });',
    `require("node:fs").writeFileSync(${JSON.stringify(join(dir, "child"))}, String(child.pid));`,
    `spawn("/bin/sh", ["-c", ${JSON.stringify(parent)}], { stdio: "ignore" });`,
    "setInterval(() => {}, 1000);",
  ].join("\n");
}

describe("REQ-061/S-1 the end of a process tree on the machine", () => {
  it("REQ-061/S-1 a direct run at its time limit leaves no child in another group and no orphan, and spares the group of fx", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-run-limits-")));
    const bystander = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
    const pidOf = async (name: string): Promise<number> => Number((await readFile(join(dir, name), "utf8")).trim());
    const started: number[] = [];
    try {
      // as `directStart` calls it, outside the enforced context: the engine stays in the group of fx
      const run = execute({ command: process.execPath, args: ["-e", engine(dir)], cwd: dir, stdin: "", env: { PATH: process.env["PATH"] ?? "" }, detached: false, reap: false, limits: { timeMs: 18_000, outputBytes: 1_048_576 } });
      await sleep(15_000);
      const [child, orphan, parent] = [await pidOf("child"), await pidOf("orphan"), await pidOf("parent")];
      started.push(child, orphan);

      // the control: before the limit both live, one leads its own group, the other has lost its parent in the group of fx
      expect([alive(child), alive(orphan), alive(bystander.pid ?? 0)]).toEqual([true, true, true]);
      expect(row(child).pgid).toBe(child);
      expect(row(orphan).ppid).not.toBe(parent);
      expect(row(orphan).pgid).toBe(row(process.pid).pgid);
      expect(row(bystander.pid ?? 0).pgid).toBe(row(process.pid).pgid);

      expect(await run).toMatchObject({ limit: "RUN_TIME_LIMIT", left: false });
      expect([alive(child), alive(orphan)]).toEqual([false, false]);
      expect(alive(bystander.pid ?? 0)).toBe(true);
    } finally {
      bystander.kill("SIGKILL");
      for (const pid of started.filter(alive)) process.kill(pid, "SIGKILL");
      await rm(dir, { recursive: true, force: true });
    }
  });
});

const HOST = "api.anthropic.com";
const RUN: Parameters<typeof openEgress>[0]["run"] = { format: 1, name: "fx-0123456789ab-20261223t101112345z-89abcdef" } as Parameters<typeof openEgress>[0]["run"];
const PUBLIC = "93.184.215.14";
const OTHER = "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n";
const ALLOWED = `CONNECT ${HOST}:443 HTTP/1.1\r\nHost: ${HOST}:443\r\n\r\n`;

interface Client {
  readonly socket: Socket;
  readonly text: () => string;
  /** Milliseconds from the opening to the close; null while it is open. */
  readonly closedAfter: () => number | null;
}

function client(path: string): Client {
  const at = performance.now();
  const socket = createConnection(path);
  let text = "";
  let after: number | null = null;
  socket.on("data", (chunk: Buffer) => (text += chunk.toString("latin1")));
  socket.on("error", () => undefined);
  socket.on("close", () => (after = performance.now() - at));
  return { socket, text: () => text, closedAfter: () => after };
}

/** The server of the proxy on a real socket; every connection it opens leads to a local server that answers in capitals. */
async function onSocket(dir: string, work: (path: string, connects: string[]) => Promise<void>): Promise<void> {
  const connects: string[] = [];
  const host = createServer((socket) => socket.on("error", () => undefined).on("data", (chunk: Buffer) => socket.write(chunk.toString("latin1").toUpperCase())));
  host.listen(0, "127.0.0.1");
  await once(host, "listening");
  const { port: local } = host.address() as AddressInfo;
  const server = egressServer({
    run: "fx-0123456789ab-20261223t101112345z-89abcdef",
    allow: [{ host: HOST, port: 443 }],
    mask: (text) => text,
    write: () => Promise.resolve(),
    lookup: () => Promise.resolve([PUBLIC]),
    connect: (address, port) => {
      connects.push(`${address}:${String(port)}`);
      return createConnection(local, "127.0.0.1");
    },
  });
  const path = join(dir, "server.sock");
  server.listen(path);
  await once(server, "listening");
  try {
    await work(path, connects);
  } finally {
    server.closeAllConnections();
    server.close();
    host.close();
  }
}

describe.concurrent("REQ-061/S-4 the proxy on a real socket", () => {
  const WAIT = { timeout: 5000, interval: 10 };
  const inFolder = async (work: (dir: string) => Promise<void>): Promise<void> => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-egress-")));
    try {
      await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it("REQ-061/S-4 its socket is the user's alone while it is open, and gone after the close", async ({ expect }) => {
    await inFolder(async (dir) => {
      const folder = join(dir, "egress");
      await mkdir(folder, { mode: 0o700 });
      const opened = await openEgress({ folder, run: RUN, root: dir, allow: [{ host: HOST, port: 443 }], mask: (text) => text });
      if (!opened.ok) throw new Error(opened.problem.message);
      const path = join(folder, "proxy.sock");
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      const refused = client(path);
      refused.socket.write(OTHER);
      await vi.waitFor(() => { expect(refused.closedAfter()).not.toBeNull(); }, WAIT);
      expect(refused.text()).toMatch(/^HTTP\/1\.1 403 /);
      await opened.close();
      await expect(stat(path)).rejects.toThrow(/ENOENT/);
      const log = await readFile(join(dir, ".fx/egress", `${RUN.name}.jsonl`), "utf8");
      expect(log.trim().split("\n").map((line) => (JSON.parse(line) as { reason: string }).reason)).toEqual(["host"]);
      expect((await stat(join(dir, ".fx/egress", `${RUN.name}.jsonl`))).mode & 0o777).toBe(0o600);
      expect((await stat(join(dir, ".fx/egress"))).mode & 0o777).toBe(0o700);
    });
  });

  it("REQ-061/S-4 an allowed request reaches the host both ways, another one is refused", async ({ expect }) => {
    await inFolder((dir) => onSocket(dir, async (path, connects) => {
      const [allowed, refused] = [client(path), client(path)];
      allowed.socket.write(`${ALLOWED}early `);
      refused.socket.write(OTHER);
      await vi.waitFor(() => { expect(allowed.text()).toMatch(/^HTTP\/1\.1 200 [\s\S]*\r\n\r\nEARLY $/); }, WAIT);
      allowed.socket.write("more");
      await vi.waitFor(() => { expect(allowed.text()).toMatch(/\r\n\r\nEARLY MORE$/); }, WAIT);
      await vi.waitFor(() => { expect(refused.closedAfter()).not.toBeNull(); }, WAIT);
      expect(refused.text()).toMatch(/^HTTP\/1\.1 403 /);
      expect(connects).toEqual([`${PUBLIC}:443`]);
      allowed.socket.destroy();
    }));
  });

  it("REQ-061/S-4 the 65th connection is closed at once, and the 64 others still answer", async ({ expect }) => {
    await inFolder((dir) => onSocket(dir, async (path) => {
      const held = Array.from({ length: 64 }, () => client(path));
      await Promise.all(held.map(({ socket }) => once(socket, "connect")));
      const extra = client(path);
      await vi.waitFor(() => { expect(extra.closedAfter()).not.toBeNull(); }, WAIT);
      expect(extra.closedAfter()).toBeLessThan(2000);
      expect(extra.text()).toBe("");
      expect(held.filter((item) => item.closedAfter() !== null)).toEqual([]);
      for (const { socket } of held) socket.write(ALLOWED);
      await vi.waitFor(() => { expect(held.filter((item) => /^HTTP\/1\.1 200 /.test(item.text())).length).toBe(64); }, WAIT);
      // a tunnel still counts as a connection
      const late = client(path);
      await vi.waitFor(() => { expect(late.closedAfter()).not.toBeNull(); }, WAIT);
      expect(late.text()).toBe("");
      for (const { socket } of held) socket.destroy();
    }));
  });

  it("REQ-061/S-4 half a request is closed within 12 seconds, while a tunnel that was accepted stays open", async ({ expect }) => {
    await inFolder((dir) => onSocket(dir, async (path) => {
      const [silent, half, whole] = [client(path), client(path), client(path)];
      half.socket.write(`CONNECT ${HOST}:443 HTTP/1.1\r\nHost:`);
      whole.socket.write(ALLOWED);
      await vi.waitFor(() => { expect([silent.closedAfter(), half.closedAfter()]).not.toContain(null); }, { timeout: 13_000, interval: 50 });
      for (const item of [silent, half]) {
        expect(item.closedAfter()).toBeGreaterThan(8000);
        expect(item.closedAfter()).toBeLessThan(12_000);
      }
      expect(whole.closedAfter()).toBeNull();
      whole.socket.write("late");
      await vi.waitFor(() => { expect(whole.text()).toMatch(/\r\n\r\nLATE$/); }, WAIT);
      whole.socket.destroy();
    }));
  });

  it("REQ-061/S-4 a host that does not read is let go when the proxy closes", async ({ expect }) => {
    await inFolder(async (dir) => {
      // connected, but a write to it never ends
      const host = new Duplex({ read: () => undefined, write: () => undefined });
      const server = egressServer({
        run: RUN.name,
        allow: [{ host: HOST, port: 443 }],
        mask: (text) => text,
        write: () => Promise.resolve(),
        lookup: () => Promise.resolve([PUBLIC]),
        connect: () => {
          setImmediate(() => host.emit("connect"));
          return host;
        },
      });
      const sides: Duplex[] = [];
      server.on("connection", (side: Duplex) => sides.push(side));
      const path = join(dir, "server.sock");
      server.listen(path);
      await once(server, "listening");
      const sender = client(path);
      sender.socket.write(`${ALLOWED}early`);
      await vi.waitFor(() => { expect(sender.text()).toMatch(/^HTTP\/1\.1 200 /); }, WAIT);
      expect(host.destroyed).toBe(false);
      // as the close of openEgress does
      server.close();
      for (const side of sides) side.destroy();
      await vi.waitFor(() => { expect(host.destroyed).toBe(true); }, WAIT);
    });
  });
});
