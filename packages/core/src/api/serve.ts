import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, renameSync, rmSync } from "node:fs";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { lstat, readEntry } from "../db/data-folder.ts";
import { type CoreDatabase, openCopy, takeLock } from "../db/database.ts";
import { statusReport } from "../import/status.ts";
import { localOwner, ROUTES } from "../rules/routes.ts";
import { listenProblem, socketEntryProblems, socketPathProblems } from "../rules/socket.ts";
import { type Clock, createApi } from "./api.ts";
import { createCopyCheck } from "./copy-check.ts";
import { createEventStream } from "./events.ts";
import { readHandlers } from "./reads.ts";
import { apiServer } from "./server.ts";

export interface ServeOptions {
  readonly folder: string;
  readonly home: string;
  readonly clock: Clock;
  readonly log: (line: string) => void;
}

type Refused = { readonly ok: false; readonly problems: readonly Problem[] };

export type ServeResult = { readonly ok: true; readonly socket: string; readonly stop: () => Promise<void> } | Refused;

function refused(problems: readonly Problem[]): Refused {
  return { ok: false, problems };
}

function apiOf(database: CoreDatabase, { folder, clock, log }: ServeOptions) {
  const check = createCopyCheck({
    status: () => Promise.resolve(statusReport({ database, folder })),
    lastImport: () => {
      const view = database.copyView();
      return "problems" in view ? null : view.importId;
    },
    clock,
  });
  const events = createEventStream({ database, clock });
  const api = createApi({
    routes: ROUTES,
    handlers: new Map([...readHandlers({ database, check }), ["events", events.handler]]),
    caller: localOwner,
    clock,
    errorId: () => randomBytes(16).toString("hex"),
    log,
  });
  return { api, events };
}

/** Listens on `first`, then gives the socket its own name: Node removes whatever is at the path it listened on when it closes. */
async function listen(server: ReturnType<typeof apiServer>, first: string, socket: string): Promise<Problem[]> {
  try {
    const listening = once(server, "listening");
    server.listen(first);
    await listening;
    chmodSync(first, 0o600);
    renameSync(first, socket);
    return [];
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
    return [listenProblem(code, socket)];
  }
}

/** Serves the API on the socket of the data folder until `stop`. */
export async function serve(options: ServeOptions): Promise<ServeResult> {
  const { folder, home, log } = options;
  const socket = `${folder}/api.sock`;
  // Not longer than the other: the limit of a socket's path holds for both.
  const first = `${folder}/new.sock`;
  const long = socketPathProblems(socket);
  if (long.length > 0) return refused(long);
  const opened = openCopy({ folder, home });
  if (!opened.ok) return refused(opened.problems);
  const { database } = opened;
  const closeDatabase = (): void => {
    for (const { code } of database.close()) log(code);
  };
  let release: (() => void) | undefined;
  let server: ReturnType<typeof apiServer> | undefined;
  let kept = false;
  try {
    const lock = takeLock(folder);
    if (!lock.ok) return refused(lock.problems);
    const { release: unlock } = lock;
    release = unlock;
    const occupied = [socket, first].flatMap((path) => socketEntryProblems(readEntry(path)));
    if (occupied.length > 0) return refused(occupied);
    for (const path of [socket, first]) rmSync(path, { force: true });
    const { api, events } = apiOf(database, options);
    if (!api.ok) return refused(api.problems);
    const listener = apiServer(api);
    server = listener;
    const failed = await listen(listener, first, socket);
    if (failed.length > 0) return refused(failed);
    const own = lstat(socket);

    async function end(): Promise<void> {
      events.close();
      const closed = new Promise<void>((resolve) => {
        listener.close(() => {
          resolve();
        });
      });
      listener.closeAllConnections();
      await closed;
      try {
        // Someone else may have put another entry there meanwhile.
        const entry = lstat(socket);
        if (entry?.ino === own?.ino && entry?.dev === own?.dev) rmSync(socket, { force: true });
      } finally {
        closeDatabase();
        unlock();
      }
    }

    let stopping: Promise<void> | undefined;
    kept = true;
    return { ok: true, socket, stop: () => (stopping ??= end()) };
  } finally {
    if (!kept) {
      if (server?.listening === true) server.close();
      closeDatabase();
      release?.();
    }
  }
}
