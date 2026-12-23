import type { CoreDatabase } from "../db/database.ts";
import type { InputValue } from "../rules/inputs.ts";
import { authorize, type Caller } from "../rules/routes.ts";
import { STREAM_LIMITS, streamAnswer, type StreamPosition } from "../rules/stream.ts";
import type { Clock, Handler } from "./api.ts";

export interface EventStreamOptions {
  readonly database: CoreDatabase;
  readonly clock: Clock;
}

export interface EventStream {
  readonly handler: Handler;
  readonly close: () => void;
}

function positionOf(value: InputValue | undefined): StreamPosition | null {
  return typeof value === "object" && "epoch" in value ? value : null;
}

function doneStream(): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start: (controller) => {
      controller.close();
    },
  });
}

export function createEventStream({ database, clock }: EventStreamOptions): EventStream {
  /** The end of each open stream: one per place taken. */
  const open = new Set<() => void>();
  let closed = false;

  function openStream(caller: Caller, from: StreamPosition | null): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    const visible = (project: string): boolean => authorize(caller, project, "user");
    let position = from;
    let sentAt = clock.steady();
    let cancelPoll: (() => void) | undefined;
    let cancelIdle: (() => void) | undefined;
    let end: () => void = () => undefined;

    /** Frees the place; false when it is free already. */
    function release(): boolean {
      cancelPoll?.();
      cancelIdle?.();
      return open.delete(end);
    }

    function awaitReader(): void {
      cancelIdle = clock.after(STREAM_LIMITS.idleMs, end);
    }

    /** Null when the read fails, reported or thrown: a throw would keep the place for ever. */
    function readEvents() {
      try {
        const read = database.eventsAfter({ after: position?.n ?? 0, limit: STREAM_LIMITS.page });
        return "problems" in read ? null : read;
      } catch {
        return null;
      }
    }

    /** Reads until there is a block to send or the stream ends. */
    function poll(controller: ReadableStreamDefaultController<Uint8Array>, done: () => void): void {
      const read = readEvents();
      if (read === null) {
        end();
        done();
        return;
      }
      const answer = streamAnswer({ position, state: read, events: read.events, silentMs: clock.steady() - sentAt, visible });
      position = answer.position;
      if (answer.text === null) {
        cancelPoll = clock.after(STREAM_LIMITS.pollMs, () => {
          poll(controller, done);
        });
        return;
      }
      sentAt = clock.steady();
      controller.enqueue(encoder.encode(answer.text));
      awaitReader();
      done();
    }

    return new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          end = () => {
            if (release()) controller.close();
          };
          open.add(end);
          awaitReader();
        },
        pull: (controller) =>
          new Promise<void>((done) => {
            cancelIdle?.();
            poll(controller, done);
          }),
        cancel: () => {
          release();
        },
      },
      // Nothing is read before the reader asks.
      { highWaterMark: 0 },
    );
  }

  return {
    handler: ({ values, caller }) => {
      if (closed) return Promise.resolve({ kind: "stream", body: doneStream() });
      if (open.size >= STREAM_LIMITS.streams) return Promise.resolve({ kind: "error", code: "STREAM_LIMIT" });
      return Promise.resolve({ kind: "stream", body: openStream(caller, positionOf(values["Last-Event-ID"])) });
    },
    close: () => {
      closed = true;
      for (const end of [...open]) end();
    },
  };
}
