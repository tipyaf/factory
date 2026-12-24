import { rmSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { createApi } from "../../../src/api/api.ts";
import { createEventStream } from "../../../src/api/events.ts";
import { type CoreDatabase, openCopy } from "../../../src/db/database.ts";
import { type Caller, localOwner, ROUTES } from "../../../src/rules/routes.ts";
import { fakeClock } from "../../support/fake-clock.ts";
import { commitToMain, dataFolder, importPair, makeCheckout, makeHome, record, rowsOf, writeList, writeState } from "../../support/import-home.ts";
import { NOW } from "../../support/read-api.ts";
import { runCore } from "../../support/read-records.ts";
import { clientOf, type StreamClient } from "../../support/stream-client.ts";

const HEARTBEAT = ": heartbeat";
const ALPHA_USER: Caller = { everywhere: null, roles: { alpha: "user" } };

/** The lines of a block as field and value; the value of `data` is parsed. */
type Block = readonly (readonly [string, unknown])[];

/** An operation of the database with its name. */
type Operation = readonly [string, (...given: readonly unknown[]) => unknown];

interface EventRow {
  readonly n: number;
  readonly project: string;
  readonly block: Block;
}

interface Bench {
  readonly ask: (lastEventId?: string, caller?: Caller) => Promise<Response>;
  readonly open: (lastEventId?: string, caller?: Caller) => Promise<StreamClient>;
  /** Moves the clock and lets the streams do what is due. */
  readonly advance: (ms: number) => Promise<void>;
  readonly close: () => void;
}

const homes: string[] = [];
const cleanups: (() => void)[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  return home;
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await setImmediate();
}

/** The API of `ROUTES` with the event stream alone, over the copy of a home and in this process. */
function openBench(home: string, wrap: (database: CoreDatabase) => CoreDatabase = (database) => database): Bench {
  const opened = openCopy({ folder: dataFolder(home), home });
  if (!opened.ok) throw new Error(JSON.stringify(opened.problems));
  const clock = fakeClock(NOW);
  const stream = createEventStream({ database: wrap(opened.database), clock });
  cleanups.push(() => {
    stream.close();
    opened.database.close();
  });

  async function ask(lastEventId?: string, caller: Caller = localOwner()): Promise<Response> {
    const handlers = new Map([["events", stream.handler]]);
    const api = createApi({ routes: ROUTES, handlers, caller: () => caller, clock, errorId: () => "0".repeat(32), log: () => undefined });
    if (!api.ok) throw new Error(JSON.stringify(api.problems));
    const headers = new Headers(lastEventId === undefined ? {} : { "Last-Event-ID": lastEventId });
    return await api.handle(new Request("http://127.0.0.1:4000/api/events", { headers }));
  }
  return {
    ask,
    open: async (lastEventId, caller) => clientOf(await ask(lastEventId, caller)),
    advance: async (ms) => {
      clock.advance(ms);
      await settle();
    },
    close: () => {
      stream.close();
    },
  };
}

function positionOf(home: string): { readonly epoch: string; readonly n: number } {
  const [copy] = rowsOf(home, "SELECT epoch, last_event FROM copy");
  return { epoch: String(copy?.["epoch"]), n: Number(copy?.["last_event"]) };
}

function idOf(home: string): string {
  const { epoch, n } = positionOf(home);
  return `${epoch}:${String(n)}`;
}

function signal(event: "ready" | "reset", id: string): Block {
  return [["id", id], ["event", event], ["data", { id }]];
}

/** The events of the copy above a number, with the block that each must give. */
function eventRows(home: string, after = 0): EventRow[] {
  const { epoch } = positionOf(home);
  const sql = "SELECT e.n, e.kind, p.key, e.record_id, e.request, e.story, e.at FROM events e JOIN projects p ON p.id = e.project_id ORDER BY e.n";
  return rowsOf(home, sql)
    .map((row): EventRow => {
      const id = `${epoch}:${String(row["n"])}`;
      const subject = { record: row["record_id"], request: row["request"], story: row["story"] };
      const data = { id, kind: row["kind"], project: row["key"], subject, at: row["at"] };
      return { n: Number(row["n"]), project: String(row["key"]), block: [["id", id], ["event", "change"], ["data", data]] };
    })
    .filter(({ n }) => n > after);
}

/** What a user of `alpha` gets of one page of events: its own, then the bare id when the page ends with others. */
function alphaBlocks(home: string, rows: readonly EventRow[]): Block[] {
  const own = rows.filter(({ project }) => project === "alpha").map(({ block }) => block);
  return rows.at(-1)?.project === "alpha" ? own : [...own, [["id", idOf(home)]]];
}

function parse(block: string | null): Block {
  if (block === null) throw new Error("the stream is done");
  return block.split("\n").map((line) => {
    const colon = line.indexOf(": ");
    const [field, value] = [line.slice(0, colon), line.slice(colon + 2)];
    return [field, field === "data" ? (JSON.parse(value) as unknown) : value];
  });
}

function taken(client: StreamClient): Block[] {
  return client.take().map(parse);
}

async function codeOf(response: Response): Promise<unknown> {
  return ((await response.json()) as { readonly code?: unknown }).code;
}

/** A database whose next read of events throws once `failure.next` is set, as a closed or locked one does. */
function throwingReads(failure: { next: boolean }): (database: CoreDatabase) => CoreDatabase {
  return (database) => ({
    ...database,
    eventsAfter: (given) => {
      if (!failure.next) return database.eventsAfter(given);
      failure.next = false;
      throw new Error("database is not open");
    },
  });
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-060/S-4 the event stream", () => {
  it("REQ-060/S-4/AC-2 a connection gets the current id, or its missed events, then heartbeats", async () => {
    const { home, one } = await importPair(newHome());
    const before = idOf(home);
    const added = Array.from({ length: 250 }, (_, index) => record(`added ${String(index)}`));
    writeState(one, "steps", [record("a"), record("b"), ...added]);
    commitToMain(one);
    await runCore(home, "import");
    // Three pages: the added records, and one `copy` event for the new main commit.
    const rows = eventRows(home);
    expect(rows).toHaveLength(251);

    const bench = openBench(home);
    const response = await bench.ask();
    expect(response.headers.get("Content-Type")).toBe("text/event-stream; charset=utf-8");
    const [fresh, replay, current] = [clientOf(response), await bench.open(before), await bench.open(idOf(home))];
    expect(parse(await fresh.next())).toEqual(signal("ready", idOf(home)));
    const missed: Block[] = [];
    while (missed.length < rows.length) missed.push(parse(await replay.next()));
    expect(missed).toEqual(rows.map(({ block }) => block));

    const clients = [fresh, replay, current];
    for (const client of clients) await client.listen();
    for (let second = 1; second < 15; second += 1) await bench.advance(1000);
    expect(clients.map((client) => client.take())).toEqual([[], [], []]);
    await bench.advance(1000);
    expect(clients.map((client) => client.take())).toEqual([[HEARTBEAT], [HEARTBEAT], [HEARTBEAT]]);
  });

  it("REQ-060/S-4/AC-2 an id of another epoch or not yet given is reset, and one of another form is refused", async () => {
    const { home } = await importPair(newHome());
    const { epoch, n } = positionOf(home);
    const otherEpoch = `${epoch.startsWith("0") ? "1" : "0"}${epoch.slice(1)}`;
    const bench = openBench(home);
    for (const id of [`${otherEpoch}:${String(n)}`, `${epoch}:${String(n + 1)}`]) {
      const client = await bench.open(id);
      expect(parse(await client.next()), id).toEqual(signal("reset", idOf(home)));
      // The stream stays open, at the current id.
      await client.listen();
      await bench.advance(1000);
      expect([client.take(), client.ended()], id).toEqual([[], false]);
    }
    const refused = await bench.ask("yesterday");
    expect([refused.status, await codeOf(refused)]).toEqual([400, "INPUT_INVALID"]);
  });

  it("REQ-060/S-4/AC-3 live and replayed events are authorized, and a new epoch resets the open streams", async () => {
    const { home, one, two } = await importPair(newHome());
    const start = positionOf(home);
    const bench = openBench(home);
    const [owner, user] = [await bench.open(), await bench.open(undefined, ALPHA_USER)];
    for (const client of [owner, user]) await client.listen();
    expect([taken(owner), taken(user)]).toEqual([[signal("ready", idOf(home))], [signal("ready", idOf(home))]]);

    const held = [record("a"), record("b")];
    writeState(one, "steps", [...held, record("c")]);
    writeState(two, "steps", [...held, record("c")]);
    await runCore(home, "import");
    const both = eventRows(home, start.n);
    expect(both.map(({ project }) => project).sort()).toEqual(["alpha", "beta"]);
    await bench.advance(1000);
    expect(taken(owner)).toEqual(both.map(({ block }) => block));
    expect(taken(user)).toEqual(alphaBlocks(home, both));

    const middle = positionOf(home);
    writeState(two, "steps", [...held, record("c"), record("d"), record("e")]);
    await runCore(home, "import");
    const others = eventRows(home, middle.n);
    expect(others.map(({ project }) => project)).toEqual(["beta", "beta"]);
    await bench.advance(1000);
    expect(taken(owner)).toEqual(others.map(({ block }) => block));
    expect(taken(user)).toEqual([[["id", idOf(home)]]]);

    const replay = await bench.open(`${start.epoch}:${String(start.n)}`, ALPHA_USER);
    await replay.listen();
    await settle();
    expect(taken(replay)).toEqual(alphaBlocks(home, eventRows(home, start.n)));

    writeState(one, "steps", held);
    await runCore(home, "import");
    expect(positionOf(home).epoch).not.toBe(start.epoch);
    await bench.advance(1000);
    const reset = [signal("reset", idOf(home))];
    expect([taken(owner), taken(user), taken(replay)]).toEqual([reset, reset, reset]);
  });

  it("REQ-060/S-4/AC-3 the first import resets a stream opened on a migrated copy, in the same epoch", async () => {
    const home = newHome();
    const checkout = makeCheckout(home, "one", "alpha");
    writeState(checkout, "steps", [record("a")]);
    commitToMain(checkout);
    await runCore(home, "migrate");
    writeList(dataFolder(home), [checkout]);
    const { epoch } = positionOf(home);
    const bench = openBench(home);
    const client = await bench.open();
    await client.listen();
    expect(taken(client)).toEqual([signal("ready", `${epoch}:0`)]);

    await runCore(home, "import");
    await bench.advance(1000);
    expect(taken(client)).toEqual([signal("reset", `${epoch}:1`)]);
  });

  it("REQ-060/S-4/AC-4 streams are capped, read on demand only, and each ended one frees exactly one place", async () => {
    const { home } = await importPair(newHome());
    const reads = { count: 0, failNext: false };
    const bench = openBench(home, (database) => {
      const operations = Object.entries(database) as unknown as readonly Operation[];
      const counted = operations.map(([name, operation]): Operation => [
        name,
        (...given: readonly unknown[]): unknown => {
          reads.count += 1;
          if (!reads.failNext) return operation(...given);
          reads.failNext = false;
          return { problems: [{ code: "DATABASE_FAILED", message: "a made-up failure", line: 0 }] };
        },
      ]);
      return Object.fromEntries(counted) as unknown as CoreDatabase;
    });
    /** Opens the one stream there is a place for. */
    async function takePlace(): Promise<StreamClient> {
      const client = await bench.open();
      expect((await bench.ask()).status).toBe(429);
      return client;
    }

    const cancelled = await bench.open();
    const unread = await bench.open();
    const listening = [await bench.open(), await bench.open(), await bench.open()];
    const sixth = await bench.ask();
    expect([sixth.status, sixth.headers.get("Retry-After"), await codeOf(sixth)]).toEqual([429, "60", "STREAM_LIMIT"]);

    await bench.advance(2000);
    expect(reads.count).toBe(0);
    expect(parse(await cancelled.next())).toEqual(signal("ready", idOf(home)));
    const asked = reads.count;
    expect(asked).toBeGreaterThan(0);
    await bench.advance(3000);
    expect(reads.count).toBe(asked);

    for (const client of listening) await client.listen();
    await cancelled.cancel();
    const second = await takePlace();
    await second.listen();
    listening.push(second);

    // 5000 ms have passed: the unread stream ends at 60000, and the cancelled one must not free a place again.
    await bench.advance(54_999);
    expect((await bench.ask()).status).toBe(429);
    await bench.advance(1);
    const third = await takePlace();
    await third.listen();
    listening.push(third);
    expect(await unread.next()).toBeNull();
    expect(listening.filter((client) => client.ended())).toHaveLength(0);

    reads.failNext = true;
    await bench.advance(1000);
    expect(listening.filter((client) => client.ended())).toHaveLength(1);
    const last = await takePlace();

    bench.close();
    await settle();
    expect(listening.map((client) => client.ended())).toEqual(listening.map(() => true));
    expect(await last.next()).toBeNull();
    expect(await (await bench.open()).next()).toBeNull();
  });

  it("REQ-060/S-4/AC-4 a client that takes a block and then nothing is ended after 60 seconds, and frees one place", async () => {
    const { home } = await importPair(newHome());
    const bench = openBench(home);
    const stalled = await bench.open();
    const listening = [await bench.open(), await bench.open(), await bench.open(), await bench.open()];
    for (const client of listening) await client.listen();
    await bench.advance(30_000);
    expect(parse(await stalled.next())).toEqual(signal("ready", idOf(home)));

    await bench.advance(59_999);
    expect((await bench.ask()).status).toBe(429);
    await bench.advance(1);
    expect([(await bench.ask()).status, (await bench.ask()).status]).toEqual([200, 429]);
    expect(await stalled.next()).toBeNull();
    expect(listening.map((client) => client.ended())).toEqual(listening.map(() => false));
  });

  it("REQ-060/S-4/AC-4 a live stream whose read throws ends and frees exactly one place, and the clock goes on", async () => {
    const { home } = await importPair(newHome());
    const failure = { next: false };
    const bench = openBench(home, throwingReads(failure));
    const live = await bench.open();
    await live.listen();
    expect(taken(live)).toEqual([signal("ready", idOf(home))]);
    for (let others = 0; others < 4; others += 1) await bench.open();
    expect((await bench.ask()).status).toBe(429);

    failure.next = true;
    await expect(bench.advance(1000)).resolves.toBeUndefined();
    expect(failure.next).toBe(false);
    expect(live.ended()).toBe(true);
    expect([(await bench.ask()).status, (await bench.ask()).status]).toEqual([200, 429]);
  });

  it("REQ-060/S-4/AC-4 a stream whose first read throws is done with no block and frees exactly one place", async () => {
    const { home } = await importPair(newHome());
    const failure = { next: true };
    const bench = openBench(home, throwingReads(failure));
    const first = await bench.open();
    for (let others = 0; others < 4; others += 1) await bench.open();
    expect((await bench.ask()).status).toBe(429);

    await expect(first.next()).resolves.toBeNull();
    expect(failure.next).toBe(false);
    expect([(await bench.ask()).status, (await bench.ask()).status]).toEqual([200, 429]);
  });
});
