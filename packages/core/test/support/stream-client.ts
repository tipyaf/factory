/** A client of an event stream: it reads the body of a response block by block. */
import { setImmediate } from "node:timers/promises";

export interface StreamClient {
  /** Asks for one block, given without its empty line; null when the stream is done. */
  readonly next: () => Promise<string | null>;
  /** Asks for blocks without a stop, from now on. */
  readonly listen: () => Promise<void>;
  /** The blocks that `listen` got since the last call. */
  readonly take: () => string[];
  readonly ended: () => boolean;
  readonly cancel: () => Promise<void>;
}

export function clientOf(response: Response): StreamClient {
  if (response.status !== 200 || response.body === null) throw new Error(`no stream: ${String(response.status)}`);
  // Node types the body as a stream of `any`.
  const body: ReadableStream<Uint8Array> = response.body;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const received: string[] = [];
  let text = "";
  let done = false;

  async function next(): Promise<string | null> {
    while (!text.includes("\n\n")) {
      const read = await reader.read();
      if (read.done) {
        if (text !== "") throw new Error(`the stream ended inside a block: ${text}`);
        done = true;
        return null;
      }
      text += decoder.decode(read.value, { stream: true });
    }
    const end = text.indexOf("\n\n");
    const block = text.slice(0, end);
    text = text.slice(end + 2);
    return block;
  }

  return {
    next,
    listen: async () => {
      void (async () => {
        for (let block = await next(); block !== null; block = await next()) received.push(block);
      })();
      await setImmediate();
    },
    take: () => received.splice(0),
    ended: () => done,
    cancel: async () => {
      await reader.cancel();
    },
  };
}
