import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { ErrorCode } from "../rules/responses.ts";

export interface ApiServerOptions {
  readonly handle: (request: Request) => Promise<Response>;
  readonly refuse: (code: ErrorCode, method: string) => Response;
}

const REQUEST_TIMEOUT_MS = 10_000;
const CHECK_INTERVAL_MS = 1000;
const INACTIVITY_MS = 60_000;
const CONNECTIONS = 64;
/** Only gives the path of a request the form of a URL. */
const ORIGIN = "http://core.invalid";

function isMethodRefused(method: string): boolean {
  try {
    new Request(ORIGIN, { method });
    return false;
  } catch {
    return true;
  }
}

function answerTo({ handle, refuse }: ApiServerOptions, { url = "", method = "", rawHeaders }: IncomingMessage): Promise<Response> {
  if (isMethodRefused(method)) return Promise.resolve(refuse("METHOD_NOT_ALLOWED", method));
  // The URL parser would turn these into another path. Its folding of `.` and `..` stays: the folded path is the one judged.
  if (method === "GET" && /^\/[^?]*[%\\]/.test(url)) return Promise.resolve(refuse("NOT_FOUND", method));
  let request: Request;
  try {
    if (!url.startsWith("/")) throw new TypeError("not a path");
    const headers = new Headers();
    for (let index = 0; index < rawHeaders.length; index += 2) headers.append(rawHeaders[index] ?? "", rawHeaders[index + 1] ?? "");
    request = new Request(`${ORIGIN}${url}`, { method, headers });
  } catch {
    return Promise.resolve(refuse("INPUT_INVALID", method));
  }
  return handle(request);
}

/** One `close` listener by connection, however many requests wait on it. */
function closeWatcher(): (socket: Duplex, run: () => void) => () => void {
  const watched = new WeakMap<Duplex, Set<() => void>>();
  return (socket, run) => {
    if (socket.destroyed) {
      run();
      return () => undefined;
    }
    let runs = watched.get(socket);
    if (runs === undefined) {
      const added = new Set<() => void>();
      socket.once("close", () => {
        for (const each of [...added]) each();
      });
      watched.set(socket, added);
      runs = added;
    }
    runs.add(run);
    return () => runs.delete(run);
  };
}

async function writeBody(body: ReadableStream<Uint8Array>, eventStream: boolean, response: ServerResponse, socket: Duplex, onClose: ReturnType<typeof closeWatcher>): Promise<void> {
  const reader = body.getReader();
  let ended = false;
  /** Ends the wait of the write under way. */
  let written: (() => void) | null = null;
  // An event stream that ends while its client does not take the last block is cut.
  const cut = (): void => {
    if (eventStream && ended && written !== null) socket.destroy();
  };
  void reader.closed.then(
    () => {
      ended = true;
      cut();
    },
    () => undefined,
  );
  const unwatch = onClose(socket, () => {
    written?.();
    void reader.cancel().catch(() => undefined);
  });
  try {
    for (let block = await reader.read(); !block.done && !socket.destroyed; block = await reader.read()) {
      const { value } = block;
      await new Promise<void>((resolve) => {
        written = () => {
          written = null;
          resolve();
        };
        response.write(value, () => written?.());
        cut();
      });
    }
    if (!socket.destroyed) response.end();
  } finally {
    unwatch();
  }
}

/** Writes a whole answer on a socket that has no response object, then closes it. */
async function writeLast(answer: Response, socket: Duplex, written: () => void): Promise<void> {
  const body = Buffer.from(await answer.arrayBuffer());
  const headers = new Headers(answer.headers);
  headers.set("Content-Length", String(body.length));
  headers.set("Connection", "close");
  const head = [`HTTP/1.1 ${String(answer.status)} `, ...[...headers].map(([name, value]) => `${name}: ${value}`), "", ""].join("\r\n");
  socket.end(Buffer.concat([Buffer.from(head, "latin1"), body]), written);
}

export function apiServer(options: ApiServerOptions): Server {
  const onClose = closeWatcher();

  async function exchange(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { socket } = request;
    request.resume();
    const answer = await answerTo(options, request);
    response.sendDate = false;
    response.writeHead(answer.status, [...answer.headers].flat());
    if (answer.body === null) {
      response.end();
      return;
    }
    const eventStream = answer.headers.get("Content-Type")?.startsWith("text/event-stream") === true;
    // A stream may have no block for long: its client must know that it is open.
    if (eventStream) response.flushHeaders();
    await writeBody(answer.body, eventStream, response, socket, onClose);
  }

  function listener(request: IncomingMessage, response: ServerResponse): void {
    exchange(request, response).catch(() => {
      request.socket.destroy();
    });
  }

  const server = createServer(
    { requireHostHeader: false, headersTimeout: REQUEST_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS, connectionsCheckingInterval: CHECK_INTERVAL_MS },
    listener,
  );
  // Without these listeners Node writes answers of its own.
  server.on("checkContinue", listener);
  server.on("checkExpectation", listener);
  // Node gives a CONNECT no response, and no longer looks after its socket.
  server.on("connect", (request, socket) => {
    const destroy = (): void => {
      socket.destroy();
    };
    socket.on("error", destroy);
    socket.on("timeout", destroy);
    answerTo(options, request)
      .then((answer) => writeLast(answer, socket, destroy))
      .catch(destroy);
  });
  server.on("clientError", (_error, socket) => {
    socket.destroy();
  });
  server.maxConnections = CONNECTIONS;
  server.timeout = INACTIVITY_MS;
  return server;
}
