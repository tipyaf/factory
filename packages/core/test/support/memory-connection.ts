/** A connection of an HTTP server that is no socket: the test writes the bytes of the client and reads those of the server. */
import type { Server } from "node:http";
import { Duplex } from "node:stream";

export interface WrittenAnswer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: string;
}

export class MemoryConnection extends Duplex {
  readonly #written: Buffer[] = [];
  #held: boolean;
  #complete: (() => void) | null = null;

  /** A held connection completes no write before `release`. */
  constructor({ held = false }: { readonly held?: boolean } = {}) {
    super();
    this.#held = held;
  }

  override _read(): void {
    // The bytes come from `push`.
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: () => void): void {
    this.#written.push(chunk);
    if (this.#held) this.#complete = callback;
    else callback();
  }

  release(): void {
    this.#held = false;
    this.#complete?.();
    this.#complete = null;
  }

  /** All that the server wrote. */
  text(): string {
    return Buffer.concat(this.#written).toString();
  }

  /** Whether the server has closed its side. */
  endedByServer(): boolean {
    return this.destroyed || this.writableFinished;
  }
}

/** Opens a connection on which the client has sent `bytes`. */
export function connect(server: Server, bytes: string, options: { readonly held?: boolean } = {}): MemoryConnection {
  const connection = new MemoryConnection(options);
  server.emit("connection", connection);
  connection.push(bytes);
  return connection;
}

/** The body of an answer sent in chunks, which must be whole. */
function joinChunks(text: string): string {
  const bytes = Buffer.from(text);
  let body = "";
  for (let from = 0; ; ) {
    const line = bytes.indexOf("\r\n", from);
    const size = line === -1 ? Number.NaN : Number.parseInt(bytes.toString("utf8", from, line), 16);
    if (Number.isNaN(size)) throw new Error("the chunks have no end");
    if (size === 0) return body;
    body += bytes.toString("utf8", line + 2, line + 2 + size);
    from = line + 2 + size + 2;
  }
}

/** Reads the first thing written as one answer; an interim one, as `100 Continue`, is then the answer. */
export function answerOf(connection: MemoryConnection): WrittenAnswer {
  const text = connection.text();
  const end = text.indexOf("\r\n\r\n");
  const [first = "", ...lines] = text.slice(0, end).split("\r\n");
  const status = /^HTTP\/1\.1 (\d{3})/.exec(first)?.[1];
  if (end === -1 || status === undefined) throw new Error(`no answer was written: ${text}`);
  const headers = new Headers(lines.map((line): [string, string] => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
  const rest = text.slice(end + 4);
  return { status: Number(status), headers, body: headers.get("Transfer-Encoding") === "chunked" ? joinChunks(rest) : rest };
}
