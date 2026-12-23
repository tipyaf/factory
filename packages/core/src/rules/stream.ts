import type { NumberedEvent } from "./events.ts";

export const STREAM_LIMITS = { streams: 5, replay: 1000, page: 100, pollMs: 1000, heartbeatMs: 15_000, idleMs: 60_000 } as const;

export interface StreamPosition {
  readonly epoch: string;
  readonly n: number;
}

export interface StreamState {
  readonly epoch: string;
  readonly last: number;
  /** The number before the oldest event held. */
  readonly floor: number;
}

export type StreamStep = "ready" | "reset" | "wait" | "events";

export function streamStep(position: StreamPosition | null, { epoch, last, floor }: StreamState): StreamStep {
  if (position === null) return "ready";
  const { n } = position;
  if (position.epoch !== epoch || n > last || n < floor || last - n > STREAM_LIMITS.replay) return "reset";
  return n === last ? "wait" : "events";
}

function block(lines: readonly string[]): string {
  return `${lines.join("\n")}\n\n`;
}

function signalBlock(event: "ready" | "reset", { epoch, n }: StreamPosition): string {
  const id = `${epoch}:${String(n)}`;
  return block([`id: ${id}`, `event: ${event}`, `data: ${JSON.stringify({ id })}`]);
}

function changeBlock(epoch: string, { n, kind, project, record, request, story, at }: NumberedEvent): string {
  const id = `${epoch}:${String(n)}`;
  const data = { id, kind, project, subject: { record, request, story }, at };
  return block([`id: ${id}`, "event: change", `data: ${JSON.stringify(data)}`]);
}

/** The blocks of one page; a bare id moves the client past the last events it may not see. */
function pageBlocks(epoch: string, events: readonly NumberedEvent[], last: NumberedEvent, visible: (project: string) => boolean): string {
  const shown = events.filter(({ project }) => visible(project)).map((event) => changeBlock(epoch, event));
  if (!visible(last.project)) shown.push(block([`id: ${epoch}:${String(last.n)}`]));
  return shown.join("");
}

export interface StreamRead {
  readonly position: StreamPosition | null;
  readonly state: StreamState;
  /** Those above the position. */
  readonly events: readonly NumberedEvent[];
  /** The time with no block. */
  readonly silentMs: number;
  readonly visible: (project: string) => boolean;
}

/** What one read of the database sends; no text when there is nothing to send yet. */
export function streamAnswer({ position, state, events, silentMs, visible }: StreamRead): {
  readonly position: StreamPosition;
  readonly text: string | null;
} {
  const current = { epoch: state.epoch, n: state.last };
  const step = streamStep(position, state);
  if (position === null || step === "ready") return { position: current, text: signalBlock("ready", current) };
  if (step === "reset") return { position: current, text: signalBlock("reset", current) };
  const last = events.at(-1);
  if (step === "events" && last !== undefined) {
    return { position: { epoch: state.epoch, n: last.n }, text: pageBlocks(state.epoch, events, last, visible) };
  }
  return { position, text: silentMs >= STREAM_LIMITS.heartbeatMs ? block([": heartbeat"]) : null };
}
