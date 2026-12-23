import { lookup as dnsLookup } from "node:dns/promises";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, readdir, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { connect as netConnect } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { egressFolderProblem, egressLine, judgeConnect, oldEgressLogs, publicAddress, type EgressPair, type EgressReason } from "../story/egress.ts";
import type { OpenEgress } from "./container.ts";

const MAX_CONNECTIONS = 64;
const REQUEST_MS = 10_000;
const CHECK_MS = 1000;
const LOG_FLAGS = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK;

export interface EgressServerInput {
  /** The name of the run. */
  readonly run: string;
  readonly allow: readonly EgressPair[];
  readonly mask: (text: string) => string;
  /** Adds a line to the log; rejects when it cannot. */
  readonly write: (line: string) => Promise<void>;
  /** Every address of a name. */
  readonly lookup: (host: string) => Promise<string[]>;
  readonly connect: (address: string, port: number) => Duplex;
}

/** Sends a status with no body and closes; what the client sent after its request is dropped. */
function refuse(socket: Duplex, status: 403 | 405): void {
  const text = status === 405 ? "Method Not Allowed" : "Forbidden";
  socket.end(`HTTP/1.1 ${String(status)} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => {
    socket.destroy();
  });
}

function opened(stream: Duplex): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (ok: boolean) => (): void => {
      resolve(ok);
    };
    stream.once("connect", settle(true));
    stream.once("close", settle(false));
    stream.on("error", settle(false));
  });
}

/** Ends `other` once `one` is closed, after what is still to be written. */
function closeWith(one: Duplex, other: Duplex): void {
  one.once("close", () => {
    if (!other.destroyed) other.end(() => other.destroy());
  });
}

/** The proxy of one run, not listening yet. */
export function egressServer(input: EgressServerInput): Server {
  let lines = 0;
  /** The sockets that had their one request. */
  const answered = new WeakSet<Duplex>();
  /** The open connections to a host. */
  const hosts = new Set<Duplex>();

  const record = async (host: string | null, port: number | null, reason: EgressReason | null): Promise<boolean> => {
    const { allowed, line } = egressLine({ at: new Date().toISOString(), run: input.run, host, port, reason, lines }, input.mask);
    if (line === null) return false;
    lines += 1;
    try {
      await input.write(line);
    } catch {
      return false;
    }
    return allowed;
  };

  const first = (socket: Duplex): boolean => {
    if (answered.has(socket)) return false;
    answered.add(socket);
    return true;
  };

  const refuseLogged = async (socket: Duplex, host: string | null, port: number | null, reason: EgressReason): Promise<void> => {
    await record(host, port, reason);
    refuse(socket, reason === "method" ? 405 : 403);
  };

  const addressOf = async (host: string): Promise<{ readonly address: string } | { readonly reason: EgressReason }> => {
    const addresses = await input.lookup(host).catch(() => []);
    const [address] = addresses;
    if (address === undefined) return { reason: "resolve" };
    return addresses.every(publicAddress) ? { address } : { reason: "address" };
  };

  const tunnel = async (socket: Duplex, host: string, port: number, head: Buffer): Promise<void> => {
    const found = await addressOf(host);
    if ("reason" in found) return refuseLogged(socket, host, port, found.reason);
    // nothing is opened towards the host before its line is written
    if (!(await record(host, port, null))) {
      refuse(socket, 403);
      return;
    }
    if (socket.destroyed) return;
    const far = input.connect(found.address, port);
    hosts.add(far);
    far.once("close", () => hosts.delete(far));
    const connected = opened(far);
    closeWith(socket, far);
    if (!(await connected)) {
      far.destroy();
      return refuseLogged(socket, host, port, "connect");
    }
    closeWith(far, socket);
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) far.write(head);
    socket.pipe(far);
    far.pipe(socket);
  };

  const server = createServer({ headersTimeout: REQUEST_MS, requestTimeout: REQUEST_MS, connectionsCheckingInterval: CHECK_MS, requireHostHeader: false });
  server.maxConnections = MAX_CONNECTIONS;
  // a host that does not answer or read must not outlive the proxy
  server.once("close", () => {
    for (const far of hosts) far.destroy();
  });
  server.on("connection", (socket: Duplex) => {
    socket.on("error", () => socket.destroy());
  });
  server.on("connect", (request, socket: Duplex, head: Buffer) => {
    // Node takes its own listeners off the socket
    socket.on("error", () => socket.destroy());
    if (!first(socket)) return;
    const verdict = judgeConnect({ method: "CONNECT", target: request.url ?? "" }, input.allow);
    const done = verdict.ok ? tunnel(socket, verdict.host, verdict.port, head) : refuseLogged(socket, verdict.host, verdict.port, verdict.reason);
    done.catch(() => socket.destroy());
  });
  const other = (request: { readonly method?: string | undefined; readonly url?: string | undefined; readonly socket: Duplex }): void => {
    const { socket } = request;
    if (!first(socket)) return;
    const verdict = judgeConnect({ method: request.method ?? "", target: request.url ?? "" }, input.allow);
    refuseLogged(socket, verdict.ok ? null : verdict.host, verdict.ok ? null : verdict.port, verdict.ok ? "method" : verdict.reason).catch(() => socket.destroy());
  };
  server.on("request", other);
  server.on("checkContinue", other);
  server.on("checkExpectation", other);
  server.on("clientError", (error: NodeJS.ErrnoException, socket: Duplex) => {
    // a timeout or a broken socket is no request
    if (error.code?.startsWith("HPE_") !== true) {
      socket.destroy();
      return;
    }
    if (first(socket)) refuseLogged(socket, null, null, "malformed").catch(() => socket.destroy());
  });
  return server;
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? "unknown error";

/** Makes `.fx` then `.fx/egress` of `root` and judges each. */
async function logFolder(root: string): Promise<string | Problem> {
  for (const folder of [".fx", ".fx/egress"] as const) {
    const path = join(root, folder);
    await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
      if (codeOf(error) !== "EEXIST") throw error;
    });
    const info = await lstat(path);
    const kind = info.isSymbolicLink() ? "link" : info.isDirectory() ? "directory" : "other";
    const unsafe = egressFolderProblem(folder, { kind, uid: info.uid, mode: info.mode }, process.getuid?.() ?? 0);
    if (unsafe !== null) return unsafe;
  }
  return join(root, ".fx", "egress");
}

async function appendLine(file: string, line: string): Promise<void> {
  const handle = await open(file, LOG_FLAGS, 0o600);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.uid !== (process.getuid?.() ?? 0)) throw new Error("the log is not a file of this user");
    await handle.chmod(0o600);
    await handle.writeFile(`${line}\n`);
  } finally {
    await handle.close();
  }
}

async function removeOldLogs(folder: string): Promise<void> {
  for (const name of oldEgressLogs(await readdir(folder), new Date().toISOString())) await rm(join(folder, name), { force: true }).catch(() => undefined);
}

async function listen(server: Server, path: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

/** Listens on `<folder>/proxy.sock` and logs in `.fx/egress` of the main checkout. */
export const openEgress: OpenEgress = async ({ folder, run, root, allow, mask }) => {
  const refused = (reason: string) => ({ ok: false, problem: problem("CONTAINER_PROXY", reason, 1) }) as const;
  let logs: string | Problem;
  try {
    logs = await logFolder(root);
    if (typeof logs !== "string") return { ok: false, problem: logs };
    await removeOldLogs(logs);
  } catch (error) {
    return refused(`the log folder of the proxy cannot be used (${codeOf(error)})`);
  }
  const file = join(logs, `${run.name}.jsonl`);
  const server = egressServer({
    run: run.name,
    allow,
    mask,
    write: (line) => appendLine(file, line),
    lookup: async (host) => (await dnsLookup(host, { all: true })).map((item) => item.address),
    connect: (address, port) => netConnect({ host: address, port }),
  });
  // a tunnel is no longer a connection of the HTTP server, so it is ended here
  const sockets = new Set<Duplex>();
  server.on("connection", (socket: Duplex) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve();
        else reject(error);
      });
      for (const socket of sockets) socket.destroy();
    });
  const socketPath = join(folder, "proxy.sock");
  try {
    await listen(server, socketPath);
    await chmod(socketPath, 0o600);
  } catch (error) {
    if (server.listening) await close().catch(() => undefined);
    return refused(`the proxy cannot listen (${codeOf(error)})`);
  }
  return { ok: true, close };
};
