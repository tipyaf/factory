import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmodSync, rmSync } from "node:fs";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { readEntry } from "../db/data-folder.ts";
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

async function listen(server: ReturnType<typeof apiServer>, socket: string): Promise<Problem[]> {
  try {
    const listening = once(server, "listening");
    server.listen(socket);
    await listening;
    chmodSync(socket, 0o600);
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
    const entry = readEntry(socket);
    const occupied = socketEntryProblems(entry);
    if (occupied.length > 0) return refused(occupied);
    if (entry !== null) rmSync(socket, { force: true });
    const { api, events } = apiOf(database, options);
    if (!api.ok) return refused(api.problems);
    const listener = apiServer(api);
    server = listener;
    const failed = await listen(listener, socket);
    if (failed.length > 0) return refused(failed);

    async function end(): Promise<void> {
      events.close();
      const closed = new Promise<void>((resolve) => {
        listener.close(() => {
          resolve();
        });
      });
      listener.closeAllConnections();
      await closed;
      rmSync(socket, { force: true });
      closeDatabase();
      unlock();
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
