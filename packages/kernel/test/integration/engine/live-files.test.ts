import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readLiveRuns, writeLiveRun } from "../../../src/engine/live-files.ts";
import { readProcesses } from "../../../src/engine/process.ts";
import { sweepRuns } from "../../../src/engine/start.ts";
import type { Problem } from "../../../src/spec/read.ts";
import type { LiveRun } from "../../../src/story/live-run.ts";

const DEAD = "fx-0123456789ab-20261223t101112345z-00000001";
const OWN = "fx-0123456789ab-20261223t101112345z-00000002";
const NEW = "fx-0123456789ab-20261223t101112345z-00000003";

const temps: string[] = [];

afterEach(async () => {
  for (const temp of temps.splice(0)) await rm(temp, { recursive: true, force: true });
});

/** An empty main checkout in a temporary folder, and a folder beside it. */
async function checkout(): Promise<{ readonly root: string; readonly outside: string }> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-live-")));
  temps.push(parent);
  const [root, outside] = [join(parent, "demo"), join(parent, "outside")];
  await mkdir(root);
  await mkdir(outside, { mode: 0o700 });
  return { root, outside };
}

function liveRun(name: string, pid: number, start: string | null): LiveRun {
  return {
    format: 1,
    name,
    target: "REQ-010/S-1",
    step: "red",
    agent: "test-author",
    runner: "direct",
    started_at: "2026-12-23T10:11:12.345Z",
    time_limit_ms: 2_700_000,
    pid,
    process_start: start,
  };
}

/** The pid of a process that has ended. */
async function endedPid(): Promise<number> {
  const child = spawn(process.execPath, ["--version"], { stdio: "ignore" });
  await once(child, "exit");
  return child.pid ?? 0;
}

/** The start of the test's own process; `null` where the process table cannot be read, as in the macOS sandbox. */
async function ownStart(): Promise<string | null> {
  return (await readProcesses())?.find((row) => row.pid === process.pid)?.start ?? null;
}

async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item: Problem) => item.code);
}

describe("REQ-061/S-2 the live files of a checkout", () => {
  it("REQ-061/S-2/AC-3 writes private files, removes the dead one alone and names the invalid one", async () => {
    const { root } = await checkout();
    const live = join(root, ".fx", "live");
    await mkdir(join(root, ".fx"));
    await chmod(join(root, ".fx"), 0o775);
    expect(await writeLiveRun(root, liveRun(DEAD, await endedPid(), "Wed Dec 23 10:11:12 2026"))).toEqual([]);
    expect(await writeLiveRun(root, liveRun(OWN, process.pid, await ownStart()))).toEqual([]);
    expect(await modeOf(live)).toBe(0o700);
    expect(await modeOf(join(live, `${OWN}.json`))).toBe(0o600);
    expect((await readdir(live)).sort()).toEqual([`${DEAD}.json`, `${OWN}.json`]);

    const half = `.${NEW}.tmp`;
    await writeFile(join(live, "notes.json"), "{}\n");
    await writeFile(join(live, half), '{ "format": 1, "na');
    expect(await sweepRuns(root, "direct")).toEqual([]);
    expect((await readdir(live)).sort()).toEqual([half, `${OWN}.json`, "notes.json"].sort());

    const { runs, problems } = await readLiveRuns(root);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.run.name).toBe(OWN);
    expect(["alive", "unknown"]).toContain(runs[0]?.state);
    expect(codes(problems)).toEqual(["LIVE_RUN_INVALID"]);
    expect(problems[0]?.message).toContain("notes.json");
    expect(await readFile(join(live, "notes.json"), "utf8")).toBe("{}\n");
  });

  it("REQ-061/S-2/AC-3 canary: a live folder that is a link is refused and nothing behind it changes", async () => {
    const { root, outside } = await checkout();
    const text = JSON.stringify(liveRun(DEAD, await endedPid(), null));
    await writeFile(join(outside, `${DEAD}.json`), text, { mode: 0o600 });
    await mkdir(join(root, ".fx"), { mode: 0o700 });
    await symlink(outside, join(root, ".fx", "live"), "dir");
    expect(codes(await sweepRuns(root, "direct"))).toEqual(["LIVE_FOLDER_UNSAFE"]);
    expect(codes(await writeLiveRun(root, liveRun(NEW, process.pid, null)))).toEqual(["LIVE_FOLDER_UNSAFE"]);
    const read = await readLiveRuns(root);
    expect(read.runs).toEqual([]);
    expect(codes(read.problems)).toEqual(["LIVE_FOLDER_UNSAFE"]);
    expect(await readdir(outside)).toEqual([`${DEAD}.json`]);
    expect(await readFile(join(outside, `${DEAD}.json`), "utf8")).toBe(text);
  });

  it("REQ-061/S-2/AC-3 canary: a folder others can write is refused, and a live file that is a link is never followed", async () => {
    const { root, outside } = await checkout();
    const live = join(root, ".fx", "live");
    expect(await readLiveRuns(root)).toEqual({ runs: [], problems: [] });
    await mkdir(live, { recursive: true });
    for (const [fxMode, liveMode] of [[0o757, 0o700], [0o700, 0o770], [0o700, 0o707]] as const) {
      await chmod(join(root, ".fx"), fxMode);
      await chmod(live, liveMode);
      expect(codes(await writeLiveRun(root, liveRun(NEW, process.pid, null)))).toEqual(["LIVE_FOLDER_UNSAFE"]);
      expect(codes(await sweepRuns(root, "direct"))).toEqual(["LIVE_FOLDER_UNSAFE"]);
      expect(await readdir(live)).toEqual([]);
    }

    await chmod(live, 0o700);
    await writeFile(join(outside, "target.json"), JSON.stringify(liveRun(DEAD, await endedPid(), null)), { mode: 0o600 });
    await symlink(join(outside, "target.json"), join(live, `${DEAD}.json`));
    expect(await sweepRuns(root, "direct")).toEqual([]);
    const { runs, problems } = await readLiveRuns(root);
    expect(runs).toEqual([]);
    expect(codes(problems)).toEqual(["LIVE_RUN_INVALID"]);
    expect(await readdir(live)).toEqual([`${DEAD}.json`]);
    expect(await readdir(outside)).toEqual(["target.json"]);
  });
});
