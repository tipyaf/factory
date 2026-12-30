/** `core serve` on its real socket (REQ-060/S-5): by hand, as a command sandbox refuses `listen` and `connect` on a socket. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commitToMain, core, makeCheckout, dataFolder, makeHome, record, writeList, writeState } from "../../support/import-home.ts";
import { get, importedHome, MAIN, openStream, startServer, stopServer, type Served } from "../../support/served.ts";

const RUN = JSON.stringify({
  run_id: "run-20261223T100000000Z-0000", at: "2026-12-23T10:00:00.000Z", level: "L1", target: "REQ-010/S-1", step: "green", agent: "developer", attempt: 1,
  engine: "claude-code", engine_version: "2.1.307", models: {}, requested_model: "m", effort: "high", tokens: { input: 1, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 2 },
  duration_ms: 1000, turns: 2, cost_reported: 0.5, cost_computed: 0.5, status: "success", raw_ref: ".factory/state/raw/secret-path.jsonl",
});
const GATE = JSON.stringify({ at: "2026-12-23T10:00:01.000Z", level: "L1", stage: "specs", target: "REQ-010/S-1", result: "pass", problems: [], fingerprints: {}, overridden: false });

const running: Served[] = [];
const homes: string[] = [];

async function start(home: string): Promise<Served> {
  const served = await startServer(home);
  running.push(served);
  return served;
}

/** Two projects: `alpha` with a step, a run and a gate, `beta` with a step only. */
async function twoProjects(): Promise<string> {
  const home = makeHome();
  homes.push(home);
  const [one, two] = [makeCheckout(home, "one", "alpha"), makeCheckout(home, "two", "beta")];
  writeState(one, "steps", [record("a")]);
  writeState(one, "runs", [RUN]);
  writeState(one, "gates", [GATE]);
  writeState(two, "steps", [record("b")]);
  for (const checkout of [one, two]) commitToMain(checkout);
  expect((await core(home, ["migrate"])).status).toBe(0);
  writeList(dataFolder(home), [one, two]);
  const imported = await core(home, ["import"]);
  expect(imported.status, imported.stderr).toBe(0);
  return home;
}

afterEach(async () => {
  for (const served of running.splice(0)) if (served.child.exitCode === null && served.child.signalCode === null) await stopServer(served, "SIGKILL");
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("core serve on its socket", () => {
  let home = "";

  beforeEach(async () => {
    home = (await importedHome()).home;
    homes.push(home);
  });

  it("answers every read route from the copy, and a resource of another project is not found", async () => {
    const { socket } = await start(await twoProjects());
    const alpha = "/api/projects/alpha";
    const idOf = async (path: string): Promise<number> => (JSON.parse((await get(socket, path)).text) as { data: { record: number }[] }).data[0]?.record ?? 0;
    const [run, gate] = [await idOf(`${alpha}/runs`), await idOf(`${alpha}/gates`)];
    const story = `${alpha}/requests/REQ-010/stories`;
    const routes = ["/api/status", "/api/projects", `${alpha}/requests`, `${alpha}/requests/REQ-010`, story, `${story}/S-1`, `${alpha}/runs`, `${alpha}/runs/${String(run)}`, `${alpha}/gates`, `${alpha}/gates/${String(gate)}`, `${alpha}/cost`];
    for (const path of routes) {
      const reply = await get(socket, path);
      expect(reply.status, `${path} ${reply.text}`).toBe(200);
      expect(reply.headers["x-content-type-options"], path).toBe("nosniff");
      expect((JSON.parse(reply.text) as { copy: { state: string } }).copy.state, path).toBe("current");
      expect(reply.text, path).not.toContain("secret-path");
      expect(reply.text, path).not.toContain(home);
    }
    for (const path of [`/api/projects/beta/runs/${String(run)}`, `/api/projects/beta/gates/${String(gate)}`, "/api/projects/gamma/runs"]) expect((await get(socket, path)).status, path).toBe(404);
  });

  it("listens on a socket of its owner only, and SIGINT and SIGTERM remove it and exit 0", async () => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      const served = await start(home);
      const entry = statSync(served.socket);
      expect(entry.isSocket()).toBe(true);
      expect(entry.mode & 0o777).toBe(0o600);
      expect(await stopServer(served, signal)).toMatchObject({ code: 0, signal: null });
      expect(existsSync(served.socket)).toBe(false);
    }
  });

  it("refuses a second start, and replaces the socket a killed server left", async () => {
    const first = await start(home);
    const second = await core(home, ["--json", "serve"]);
    expect(second.status).toBe(1);
    expect(JSON.parse(second.stdout)).toMatchObject({ socket: null, problems: [{ code: "SERVER_RUNNING" }] });
    expect((await get(first.socket, "/api/status")).status).toBe(200);

    await stopServer(first, "SIGKILL");
    expect(existsSync(first.socket)).toBe(true);
    const third = await start(home);
    expect((await get(third.socket, "/api/status")).status).toBe(200);
  });

  it("stops within 5 seconds with an open stream, on one signal or two, and frees the lock", async () => {
    for (const signals of [["SIGTERM"], ["SIGINT", "SIGTERM"]] as const) {
      const served = await start(home);
      const stream = await openStream(served.socket);
      await stream.until("event: ready");
      // A server that never stops is killed, long after the promised time: a failure, not a hang (ADR-0076).
      const kill = setTimeout(() => { served.child.kill("SIGKILL"); }, 15_000);
      const stopped = await stopServer(served, ...signals);
      clearTimeout(kill);
      expect(stopped).toMatchObject({ code: 0, signal: null });
      expect(stopped.ms).toBeLessThan(5000);
      await stream.closed;
      expect(existsSync(served.socket)).toBe(false);
    }
    await start(home);
  });

  it("still answers, and stops cleanly, once the reader of its log is gone", async () => {
    const served = await start(home);
    expect((await get(served.socket, "/api/nowhere")).status).toBe(404);
    served.child.stderr?.destroy();
    for (let request = 1; request <= 5; request += 1) expect((await get(served.socket, "/api/nowhere")).status, `request ${String(request)}`).toBe(404);
    expect(await stopServer(served, "SIGTERM")).toMatchObject({ code: 0, signal: null });
    expect(existsSync(served.socket)).toBe(false);
  });

  it("starts, answers and stops cleanly when nobody reads its output", async () => {
    const socket = join(dataFolder(home), "api.sock");
    const child = spawn(process.execPath, [MAIN, "serve"], { env: { ...process.env, HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
    try {
      child.stdout.destroy();
      child.stderr.destroy();
      // No limit of duration (ADR-0076): the wait ends with the socket, or with the server.
      while (!existsSync(socket) && child.exitCode === null && child.signalCode === null) await pause(20);
      expect(existsSync(socket)).toBe(true);
      for (let request = 1; request <= 3; request += 1) expect((await get(socket, "/api/nowhere")).status, `request ${String(request)}`).toBe(404);
      const ended = once(child, "exit");
      child.kill("SIGTERM");
      expect(await ended).toEqual([0, null]);
    } finally {
      child.kill("SIGKILL");
    }
  });
});
