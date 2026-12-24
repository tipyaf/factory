/** What `serve` leaves behind when it stops, in this process and on a real socket (REQ-060/S-5): by hand, as a command sandbox refuses the socket. */
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serve } from "../../../src/api/serve.ts";
import { takeLock } from "../../../src/db/database.ts";
import { type FakeClock, fakeClock } from "../../support/fake-clock.ts";
import { core, dataFolder, makeHome } from "../../support/import-home.ts";
import { NOW } from "../../support/read-api.ts";
import { get, openStream } from "../../support/served.ts";

const TEXT = "a file of someone else\n";

let home = "";
let folder = "";

async function start(clock: FakeClock = fakeClock(NOW)): Promise<{ readonly socket: string; readonly stop: () => Promise<void> }> {
  const started = await serve({ folder, home, clock, log: () => undefined });
  if (!started.ok) throw new Error(JSON.stringify(started.problems));
  return started;
}

/** Leaves a socket at `path` that nobody listens on, as a killed process does: Node removes only the name it listened on. */
async function staleSocket(path: string): Promise<void> {
  const server = createServer();
  const used = join(folder, "used");
  server.listen(used);
  await once(server, "listening");
  renameSync(used, path);
  server.close();
  await once(server, "close");
}

/** The database is closed, its side files gone with it, and the lock is free. */
function expectReleased(): void {
  expect(readdirSync(folder).filter((name) => name.startsWith("factory.db"))).toEqual(["factory.db"]);
  const lock = takeLock(folder);
  expect(lock).toMatchObject({ ok: true });
  if (lock.ok) lock.release();
}

beforeEach(async () => {
  home = makeHome();
  folder = dataFolder(home);
  expect((await core(home, ["migrate"])).status).toBe(0);
});

afterEach(() => {
  chmodSync(folder, 0o700);
  rmSync(home, { recursive: true, force: true });
});

describe("the stop of serve", () => {
  it("ends the open streams first, once however often it is called, and frees the database and the lock", async () => {
    const clock = fakeClock(NOW);
    const { socket, stop } = await start(clock);
    const streams = [await openStream(socket), await openStream(socket)];
    for (const stream of streams) await stream.until("event: ready\ndata: ");
    await vi.waitFor(() => { expect(clock.pending()).toBe(streams.length); });

    const stopping = stop();
    // From here on, no stream reads the database again.
    expect(clock.pending()).toBe(0);
    expect(stop()).toBe(stopping);
    await stopping;
    for (const stream of streams) await stream.closed;
    expect(existsSync(socket)).toBe(false);
    expectReleased();

    const again = await start();
    expect((await get(again.socket, "/api/nowhere")).status).toBe(404);
    await again.stop();
  });

  it("leaves what someone else put in place of its socket", async () => {
    const withFile = await start();
    rmSync(withFile.socket);
    writeFileSync(withFile.socket, TEXT);
    await withFile.stop();
    expect(readFileSync(withFile.socket, "utf8")).toBe(TEXT);
    expectReleased();

    rmSync(withFile.socket);
    const withFolder = await start();
    rmSync(withFolder.socket);
    mkdirSync(withFolder.socket);
    await withFolder.stop();
    expect(statSync(withFolder.socket).isDirectory()).toBe(true);
    expectReleased();
  });

  it("frees the lock when its socket cannot be removed", async () => {
    const { stop } = await start();
    chmodSync(folder, 0o500);
    await expect(stop()).rejects.toMatchObject({ code: "EACCES" });
    chmodSync(folder, 0o700);
    const lock = takeLock(folder);
    expect(lock).toMatchObject({ ok: true });
    if (lock.ok) lock.release();
  });

  it("listens under another name first, whose stale socket it replaces and whose file it refuses", async () => {
    await staleSocket(join(folder, "new.sock"));
    expect(statSync(join(folder, "new.sock")).isSocket()).toBe(true);
    const { socket, stop } = await start();
    expect(readdirSync(folder).filter((name) => name.endsWith(".sock"))).toEqual(["api.sock"]);
    expect(statSync(socket).mode & 0o777).toBe(0o600);
    await stop();
    writeFileSync(join(folder, "new.sock"), TEXT);
    expect(await serve({ folder, home, clock: fakeClock(NOW), log: () => undefined })).toMatchObject({ ok: false, problems: [{ code: "SOCKET_PATH_OCCUPIED", path: join(folder, "new.sock") }] });
    expect(readFileSync(join(folder, "new.sock"), "utf8")).toBe(TEXT);
    expectReleased();
  });
});
