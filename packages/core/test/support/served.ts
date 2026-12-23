/** `core serve` as a real process on its Unix socket, and a client of it. For the host tests: a command sandbox refuses the socket. */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { type IncomingMessage, request as httpRequest } from "node:http";
import { join } from "node:path";
import { importPair, makeHome, type ImportedPair } from "./import-home.ts";

export const MAIN = join(import.meta.dirname, "..", "..", "src", "cli", "main.ts");

export interface Reply {
  readonly status: number;
  readonly headers: IncomingMessage["headers"];
  readonly text: string;
}

export interface Served {
  readonly child: ChildProcess;
  readonly socket: string;
  readonly log: () => string;
  /** Resolves with the exit code and the signal once the process has ended. */
  readonly ended: Promise<readonly [number | null, NodeJS.Signals | null]>;
}

export interface Stream {
  readonly text: () => string;
  /** Waits until the text holds `part`; fails after 15 seconds. */
  readonly until: (part: string) => Promise<string>;
  readonly closed: Promise<void>;
  readonly leave: () => void;
}

export async function importedHome(): Promise<ImportedPair> {
  return await importPair(makeHome());
}

/** Starts `core --json serve` and waits for its one document. */
export async function startServer(home: string): Promise<Served> {
  const child = spawn(process.execPath, [MAIN, "--json", "serve"], { env: { ...process.env, HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
  const ended = new Promise<readonly [number | null, NodeJS.Signals | null]>((resolve) => child.once("close", (code, signal) => { resolve([code, signal]); }));
  let [out, log] = ["", ""];
  child.stderr.on("data", (chunk: Buffer) => { log += chunk.toString(); });
  const socket = await new Promise<string>((resolve, reject) => {
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (!out.includes("\n")) return;
      const { socket: path } = JSON.parse(out) as { socket: string | null };
      if (path === null) reject(new Error(`core serve refused: ${out}`));
      else resolve(path);
    });
    void ended.then(() => { reject(new Error(`core serve ended early: ${out}${log}`)); });
  });
  return { child, socket, log: () => log, ended };
}

/** Sends the signals and returns how the process ended and after how many milliseconds. */
export async function stopServer(served: Served, ...signals: readonly NodeJS.Signals[]): Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null; readonly ms: number }> {
  const start = performance.now();
  for (const signal of signals) served.child.kill(signal);
  const [code, signal] = await served.ended;
  return { code, signal, ms: performance.now() - start };
}

export async function get(socket: string, path: string): Promise<Reply> {
  const sent = httpRequest({ socketPath: socket, path, agent: false });
  sent.end();
  const [reply] = (await once(sent, "response")) as [IncomingMessage];
  let text = "";
  for await (const chunk of reply) text += String(chunk);
  return { status: reply.statusCode ?? 0, headers: reply.headers, text };
}

export async function openStream(socket: string, lastEventId?: string): Promise<Stream> {
  const sent = httpRequest({ socketPath: socket, path: "/api/events", agent: false, headers: lastEventId === undefined ? {} : { "Last-Event-ID": lastEventId } });
  sent.end();
  const [reply] = (await once(sent, "response")) as [IncomingMessage];
  if (reply.statusCode !== 200) throw new Error(`the stream answered ${String(reply.statusCode)}`);
  let text = "";
  reply.on("data", (chunk: Buffer) => { text += chunk.toString(); });
  // The end of the server is an `aborted` error for the client: `close` follows it.
  reply.on("error", () => undefined);
  sent.on("error", () => undefined);
  const closed = new Promise<void>((resolve) => reply.once("close", () => { resolve(); }));
  const until = async (part: string): Promise<string> => {
    const limit = performance.now() + 15_000;
    while (!text.includes(part)) {
      if (performance.now() > limit) throw new Error(`no "${part}" in the stream: ${text}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return text;
  };
  return { text: () => text, until, closed, leave: () => { sent.destroy(); } };
}
