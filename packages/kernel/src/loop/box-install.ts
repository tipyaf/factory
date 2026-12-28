import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import { mkdir, rm } from "node:fs/promises";
import type net from "node:net";
import path from "node:path";
import { installSandbox, registryProxyDecision } from "../check/box-install.ts";
import type { CommandResult } from "./sandboxed.ts";

const MAX_TUNNELS = 32;
const INSTALL_TIMEOUT_MS = 600_000;
const FORBIDDEN = "HTTP/1.1 403 Forbidden\r\n\r\n";

export interface ProxyCounts {
  readonly tunnels: number;
  readonly refused: number;
}

/** Serves an HTTP CONNECT proxy on `socketPath` that tunnels only to registry.npmjs.org:443. */
export async function startRegistryProxy(
  socketPath: string,
  connect: (host: string, port: number) => net.Socket,
): Promise<{ close(): Promise<ProxyCounts> }> {
  let tunnels = 0;
  let refused = 0;
  let open = 0;
  const sockets = new Set<net.Socket>();
  const refuse = (_req: http.IncomingMessage, res: http.ServerResponse): void => {
    refused++;
    res.statusCode = 403;
    res.end();
  };
  // requireHostHeader false and a checkExpectation listener keep Node from answering 400 or 417 itself.
  const server = http.createServer({ requireHostHeader: false }, refuse);
  server.on("checkExpectation", refuse);
  server.on("connection", (socket: net.Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  /** Answers `text`, then destroys the socket. */
  const answerAndDestroy = (socket: net.Socket, text: string): void => {
    socket.on("error", () => socket.destroy());
    if (socket.writable) socket.write(text, () => socket.destroy());
    else socket.destroy();
  };
  const answerAndEnd = (socket: net.Socket, text: string): void => {
    refused++;
    socket.end(text);
  };

  server.on("connect", (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
    const tunnel: { up?: net.Socket } = {};
    socket.on("error", () => {
      socket.destroy();
      tunnel.up?.destroy();
    });
    if (registryProxyDecision(req.method ?? "", req.url ?? "") === "refuse") {
      answerAndEnd(socket, FORBIDDEN);
      return;
    }
    if (open >= MAX_TUNNELS) {
      answerAndEnd(socket, "HTTP/1.1 503 Service Unavailable\r\n\r\n");
      return;
    }
    tunnels++;
    open++;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      open--;
    };
    const up = connect("registry.npmjs.org", 443);
    tunnel.up = up;
    sockets.add(up);
    let established = false;
    const destroyBoth = (): void => {
      socket.destroy();
      up.destroy();
    };
    socket.on("close", () => {
      release();
      up.destroy();
    });
    up.on("close", () => {
      sockets.delete(up);
      release();
      if (established) socket.destroy();
    });
    up.on("error", () => {
      if (established) {
        destroyBoth();
        return;
      }
      up.destroy();
      if (socket.writable) socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      else socket.destroy();
    });
    up.once("connect", () => {
      if (socket.destroyed) {
        up.destroy();
        return;
      }
      established = true;
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) up.write(head);
      socket.pipe(up);
      up.pipe(socket);
    });
  });
  server.on("upgrade", (_req: http.IncomingMessage, socket: net.Socket) => {
    refused++;
    answerAndDestroy(socket, FORBIDDEN);
  });
  server.on("clientError", (_err: Error, socket: net.Socket) => {
    refused++;
    answerAndDestroy(socket, "HTTP/1.1 400 Bad Request\r\n\r\n");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    async close(): Promise<ProxyCounts> {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      await rm(socketPath, { force: true });
      return { tunnels, refused };
    },
  };
}

export interface InstallDeps {
  readonly platform: string;
  readonly pnpm: string;
  readonly home: string;
  readonly proxyDir: string;
  readonly connect: (host: string, port: number) => net.Socket;
  readonly spawn: (command: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, timeoutMs: number) => Promise<CommandResult>;
}

export interface InstallOutcome {
  readonly code: number;
  readonly timedOut: boolean;
  readonly tunnels: number;
  readonly refused: number;
}

/** Runs the install in its sandbox behind the registry proxy, and always removes `proxyDir`. */
export async function runInstall(work: string, store: string, deps: InstallDeps): Promise<InstallOutcome> {
  const socket = path.join(deps.proxyDir, "registry.sock");
  const sandbox = installSandbox({ pnpm: deps.pnpm, work, store, home: deps.home, socket }, deps.platform);
  if ("problems" in sandbox) {
    throw new Error(sandbox.problems.map((p) => `${p.code}: ${p.message}`).join("; "));
  }
  await mkdir(deps.proxyDir, { mode: 0o700 });
  let proxy: { close(): Promise<ProxyCounts> } | undefined;
  try {
    proxy = await startRegistryProxy(socket, deps.connect);
    const result = await deps.spawn(sandbox.argv[0] ?? "", sandbox.argv.slice(1), work, sandbox.env, INSTALL_TIMEOUT_MS);
    const counts = await proxy.close();
    proxy = undefined;
    return { code: result.code, timedOut: result.timedOut === true, tunnels: counts.tunnels, refused: counts.refused };
  } finally {
    await proxy?.close().catch(() => undefined);
    await rm(deps.proxyDir, { recursive: true, force: true });
  }
}

/**
 * Spawns `command` with exactly `env`, drops its output and kills its whole group at the timeout. `started` receives the
 * child, which leads that group: this file imports no other kernel file for it (REQ-048/S-4).
 */
export function installSpawn(command: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, timeoutMs: number, started?: (child: ChildProcess) => void): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(command, args, { cwd, env: { ...env }, stdio: "ignore", detached: true });
    } catch {
      resolve({ code: 127, output: "", timedOut: false });
      return;
    }
    started?.(child);
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has already ended.
      }
    }, timeoutMs);
    const finish = (result: CommandResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.on("error", () => {
      finish({ code: 127, output: "", timedOut: false });
    });
    child.on("close", (code) => {
      finish({ code: code ?? 1, output: "", timedOut });
    });
  });
}
