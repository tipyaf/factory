/**
 * The API of `ROUTES` with the read handlers, over the copy of a home and in this process.
 * The two modules are given by the test file: this one holds their types only.
 */
import { createApi } from "../../src/api/api.ts";
import type { createCopyCheck } from "../../src/api/copy-check.ts";
import type { readHandlers } from "../../src/api/reads.ts";
import { type CoreDatabase, openCopy } from "../../src/db/database.ts";
import { statusReport } from "../../src/import/status.ts";
import { type Caller, localOwner, ROUTES } from "../../src/rules/routes.ts";
import { type FakeClock, fakeClock } from "./fake-clock.ts";
import { dataFolder } from "./import-home.ts";

export const NOW = "2026-12-23T10:00:00.000Z";

export interface ReadModules {
  readonly createCopyCheck: typeof createCopyCheck;
  readonly readHandlers: typeof readHandlers;
}

export type CopyChecker = ReturnType<typeof createCopyCheck>;

export interface ReadOptions {
  readonly caller?: Caller;
  /** Makes the check of the handlers from the real one. */
  readonly check?: (real: CopyChecker) => CopyChecker;
  /** Operations that replace those of the database, for the handlers only. */
  readonly operations?: Partial<CoreDatabase>;
}

export interface ReadBody {
  readonly copy: Readonly<Record<string, unknown>>;
  readonly data: unknown;
  readonly next?: string | null;
}

export interface ReadAnswer {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  readonly body: ReadBody;
}

export interface ReadApi {
  readonly clock: FakeClock;
  readonly get: (path: string) => Promise<ReadAnswer>;
  /** Follows `next` to the end and gives the data of each page. */
  readonly pages: (path: string) => Promise<(readonly unknown[])[]>;
  /** The text of every response so far. */
  readonly texts: () => string;
  readonly close: () => void;
}

const MAXIMUM_PAGES = 20;

export function openReadApi(modules: ReadModules, home: string, { caller = localOwner(), check = (real) => real, operations = {} }: ReadOptions = {}): ReadApi {
  const folder = dataFolder(home);
  const opened = openCopy({ folder, home });
  if (!opened.ok) throw new Error(JSON.stringify(opened.problems));
  const { database } = opened;
  const clock = fakeClock(NOW);
  const real = modules.createCopyCheck({
    status: () => Promise.resolve(statusReport({ database, folder })),
    lastImport: () => {
      const view = database.copyView();
      return "problems" in view ? null : view.importId;
    },
    clock,
  });
  let errors = 0;
  const api = createApi({
    routes: ROUTES,
    handlers: modules.readHandlers({ database: { ...database, ...operations }, check: check(real) }),
    caller: () => caller,
    clock,
    errorId: () => {
      errors += 1;
      return errors.toString(16).padStart(32, "0");
    },
    log: () => undefined,
  });
  if (!api.ok) throw new Error(JSON.stringify(api.problems));

  const texts: string[] = [];
  async function get(path: string): Promise<ReadAnswer> {
    if (!api.ok) throw new Error("the API is not sound");
    const response = await api.handle(new Request(`http://127.0.0.1:4000${path}`));
    const text = await response.text();
    texts.push(text);
    return { status: response.status, headers: response.headers, text, body: JSON.parse(text) as ReadBody };
  }
  return {
    clock,
    get,
    pages: async (path) => {
      const found: (readonly unknown[])[] = [];
      let next: string | null = null;
      do {
        if (found.length === MAXIMUM_PAGES) throw new Error(`${path} has no last page`);
        const { status, text, body }: ReadAnswer = await get(next === null ? path : `${path}&before=${next}`);
        if (status !== 200 || body.next === undefined) throw new Error(`${path} gives no page: ${text}`);
        found.push(body.data as readonly unknown[]);
        next = body.next;
      } while (next !== null);
      return found;
    },
    texts: () => texts.join("\n"),
    close: () => {
      database.close();
    },
  };
}
