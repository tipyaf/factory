import { spawn } from "node:child_process";
import { once } from "node:events";
import { statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runContainer } from "../../../src/engine/container.ts";
import { writeLiveRun } from "../../../src/engine/live-files.ts";
import { readProcesses } from "../../../src/engine/process.ts";
import { mayBeLeft, sweepRuns, type EngineCall } from "../../../src/engine/start.ts";
import type { Problem } from "../../../src/spec/read.ts";
import type { LiveRun } from "../../../src/story/live-run.ts";
import { readRunnerSettings } from "../../../src/story/runner-settings.ts";
import { fakePodman, type FakeContainer, type FakePodman, type PodmanEvent, type PodmanPlan } from "../../support/fake-podman.ts";

const OWN = "fx-0123456789ab-20261223t101112345z-00000001";
const DEAD = "fx-0123456789ab-20261223t091112345z-00000002";
const ALIVE = "fx-0123456789ab-20261223t091112345z-00000003";
const OTHER = "fx-ba9876543210-20261223t091112345z-00000004";
const DEAD_START = "Wed Dec 23 09:11:12 2026";

const PROMPT = "zz-prompt ".repeat(20_000);
const ACCESS = "zz-access-token";
const REFRESH = "zz-refresh-token";
const MINUTE_MS = 60_000;
const TIME_MINUTES = 5;
const ALLOWLIST: readonly string[] = ['  egress: ["api.anthropic.com:443"]'];
/** The variables the Podman client may get; macOS adds the last one to every process. */
const CLIENT_ENV = ["PATH", "HOME", "LANG", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "CONTAINERS_CONF", "__CF_USER_TEXT_ENCODING"];
/** Variables a shell sets by itself: the fake is started through one. */
const SHELL_ENV = ["PWD", "OLDPWD", "SHLVL", "_"];

const temps: string[] = [];
/** Folders to open again before `temps` can be removed. */
const stuck: string[] = [];
const savedConfig = process.env["CLAUDE_CONFIG_DIR"];

afterEach(async () => {
  if (savedConfig === undefined) Reflect.deleteProperty(process.env, "CLAUDE_CONFIG_DIR");
  else process.env["CLAUDE_CONFIG_DIR"] = savedConfig;
  for (const path of stuck.splice(0)) await chmod(path, 0o700);
  for (const temp of temps.splice(0)) await rm(temp, { recursive: true, force: true });
});

interface World {
  /** The main checkout. */
  readonly root: string;
  readonly worktree: string;
  /** The parent of the run folders. */
  readonly runtime: string;
  readonly config: string;
  readonly podman: FakePodman;
  /** The folder each proxy was opened with, and its mode at that time, null when it was no folder. */
  readonly proxies: { readonly folder: string; readonly mode: number | null }[];
}

/** A main checkout with a worktree beside it, a private runtime folder and a fake Podman; `list` gives the containers already there. */
async function world(plan: Partial<PodmanPlan> = {}, list: (root: string) => readonly FakeContainer[] = () => []): Promise<World> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-container-")));
  temps.push(parent);
  const [root, worktree, runtime, config] = [join(parent, "demo"), join(parent, "demo.worktrees", "REQ-010-S-1"), join(parent, "runtime"), join(parent, "config")];
  for (const path of [join(root, "node_modules"), worktree, config]) await mkdir(path, { recursive: true });
  await mkdir(runtime, { mode: 0o700 });
  await writeFile(join(worktree, ".git"), `gitdir: ${root}/.git/worktrees/REQ-010-S-1\n`);
  return { root, worktree, runtime, config, podman: await fakePodman(join(parent, "podman"), { runtimeFolder: runtime, ...plan }, list(root)), proxies: [] };
}

/** Writes the login file of the user, ending `lastsMs` from now, and points `CLAUDE_CONFIG_DIR` to it. */
async function writeLogin(config: string, lastsMs: number): Promise<void> {
  const claudeAiOauth = { accessToken: ACCESS, refreshToken: REFRESH, expiresAt: Date.now() + lastsMs, scopes: ["user:inference"] };
  await writeFile(join(config, ".credentials.json"), JSON.stringify({ claudeAiOauth }), { mode: 0o600 });
  process.env["CLAUDE_CONFIG_DIR"] = config;
}

function liveRun(name: string, pid: number, start: string | null): LiveRun {
  return { format: 1, name, target: "REQ-010/S-1", step: "red", agent: "test-author", runner: "container", started_at: "2026-12-23T10:11:12.345Z", time_limit_ms: TIME_MINUTES * MINUTE_MS, pid, process_start: start };
}

function engineCall({ root, worktree, config, podman }: World, maxContainers: number, home: string, egress: readonly string[]): EngineCall {
  return {
    run: liveRun(OWN, process.pid, null),
    root,
    workdir: worktree,
    invocation: { command: process.execPath, args: ["-p"], cwd: worktree, stdin: PROMPT, env: { PATH: process.env["PATH"] ?? "", HOME: home, CLAUDE_CONFIG_DIR: config, FX_ZZ: "zz" } },
    readablePaths: [join(root, "node_modules")],
    protectedPaths: [join(worktree, ".git"), join(worktree, ".gitmodules")],
    settings: readRunnerSettings(["runner:", `  time_minutes: ${String(TIME_MINUTES)}`, "  memory_mb: 512", `  max_containers: ${String(maxContainers)}`, ...egress, ""].join("\n")).settings,
    detached: false,
    reap: false,
    ready: () => {
      podman.mark("ready");
      return Promise.resolve();
    },
    mask: (text) => text,
  };
}

interface Changes {
  readonly home?: string;
  /** The lines of the allowlist in the `runner` block; the documented one by default. */
  readonly egress?: readonly string[];
  /** Told what the proxy is opened with. */
  readonly opening?: (input: { readonly folder: string; readonly root: string; readonly allow: unknown }) => void;
  /** Done at the end of each closing of the proxy, with the folder of its socket. */
  readonly closing?: (folder: string) => Promise<void>;
}

/** Runs the container with short waits and a proxy that marks its opening and its closing. */
function start(place: World, maxContainers = 2, wait = { settleMs: 100, retryMs: 100, maxMs: MINUTE_MS }, changes: Changes = {}): ReturnType<typeof runContainer> {
  const { podman, runtime } = place;
  return runContainer(engineCall(place, maxContainers, changes.home ?? homedir(), changes.egress ?? ALLOWLIST), {
    podman: podman.bin,
    runtimeFolder: runtime,
    place: wait,
    egress: ({ folder, root, allow }) => {
      changes.opening?.({ folder, root, allow });
      const found = statSync(folder, { throwIfNoEntry: false });
      place.proxies.push({ folder, mode: found?.isDirectory() === true ? found.mode & 0o777 : null });
      podman.mark("proxy open");
      const close = (): Promise<void> => {
        podman.mark("proxy close");
        return changes.closing?.(folder) ?? Promise.resolve();
      };
      return Promise.resolve({ ok: true, close });
    },
  });
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item: Problem) => item.code);
}

function calls(events: readonly PodmanEvent[], command: string): PodmanEvent[] {
  return events.filter((item) => item.args[0] === command);
}

function count(events: readonly PodmanEvent[], event: string): number {
  return events.filter((item) => item.event === event).length;
}

/** What holds after every run: its container removed by name once its client is gone, the proxy closed, no run folder and no token in a Podman call. */
async function expectClean({ podman, runtime }: World): Promise<PodmanEvent[]> {
  const events = await podman.events();
  const removals = calls(events, "rm").filter((item) => item.args.includes(OWN));
  expect(removals.length).toBeGreaterThanOrEqual(calls(events, "run").length);
  for (const removal of removals) {
    expect(removal.args).toContain("--force");
    expect(removal.clients).not.toContain(OWN);
  }
  expect(await podman.containers()).not.toContain(OWN);
  expect(count(events, "proxy close")).toBe(count(events, "proxy open"));
  expect(await readdir(runtime)).toEqual([]);
  for (const { args, env } of events) {
    const text = JSON.stringify([args, env]);
    for (const token of [ACCESS, REFRESH]) expect(text).not.toContain(token);
    expect(Object.keys(env).filter((key) => ![...CLIENT_ENV, ...SHELL_ENV].includes(key))).toEqual([]);
  }
  return events;
}

/** What `podman run` finds: a private folder with a login copy that cannot be renewed, and the call without the user's own folder. */
function expectPrivateCopy(run: PodmanEvent | undefined): void {
  expect(run?.found).toMatchObject({ loginMode: 0o600, folderMode: 0o700, callMode: 0o600 });
  expect(run?.found?.login).toContain(ACCESS);
  expect(run?.found?.login).not.toContain(REFRESH);
  expect(run?.found?.call).not.toContain("CLAUDE_CONFIG_DIR");
}

describe("REQ-061/S-3 a container run over a fake Podman", () => {
  it("REQ-061/S-3/AC-6 canary: a broken nested sandbox and a login that ends too soon get no byte of the prompt", async () => {
    const broken = await world({ plays: [{ probeFails: true }] });
    await writeLogin(broken.config, 60 * MINUTE_MS);
    const refused = await start(broken);
    expect(refused.ok ? [] : codes(refused.problems)).toEqual(["CONTAINER_SANDBOX"]);
    expect(await broken.podman.prompts()).toEqual([""]);
    const events = await expectClean(broken);
    expect(count(events, "ready")).toBe(0);
    expectPrivateCopy(calls(events, "run")[0]);
    // The proxy gets the folder the container will mount, already made and private.
    expect(broken.proxies).toEqual([{ folder: join(broken.runtime, `fx-agent-${OWN}`, "egress"), mode: 0o700 }]);

    const short = await world();
    // The need is the time limit plus ten minutes.
    await writeLogin(short.config, (TIME_MINUTES + 9) * MINUTE_MS);
    const early = await start(short);
    expect(early.ok ? [] : codes(early.problems)).toEqual(["CONTAINER_LOGIN"]);
    expect(await short.podman.prompts()).toEqual([]);
    expect(count(await expectClean(short), "ready")).toBe(0);
  });

  it("REQ-061/S-3/AC-6 waits for a place with nothing left of its own, then starts again and sends the prompt once", async () => {
    const rival: FakeContainer = {
      name: OTHER,
      state: "running",
      created: Date.now() - MINUTE_MS,
      labels: { "factory.run": OTHER, "factory.checkout": "/home/u/other", "factory.pid": String(process.pid), "factory.process-start": "" },
      pid: null,
      exitCode: 0,
      leaves: true,
    };
    const place = await world({}, () => [rival]);
    await writeLogin(place.config, 60 * MINUTE_MS);
    const result = await start(place, 1);
    expect(result).toMatchObject({ ok: true, end: { code: 0, stdout: '{"type":"engine-line"}\n', left: false, limit: null } });
    expect(await place.podman.prompts()).toEqual(["", PROMPT]);

    const events = await expectClean(place);
    const [first, second] = calls(events, "run");
    expect(calls(events, "run")).toHaveLength(2);
    expectPrivateCopy(second);
    const between = events.slice(events.indexOf(first as PodmanEvent), events.indexOf(second as PodmanEvent));
    const asked = between.findLastIndex((item) => ["ps", "ls", "list"].includes(item.args[0] ?? ""));
    const removed = between.findIndex((item) => item.args[0] === "rm");
    const closed = between.findIndex((item) => item.event === "proxy close");
    expect(removed).toBeGreaterThan(0);
    expect(closed).toBeGreaterThan(0);
    expect(asked).toBeGreaterThan(Math.max(removed, closed));
    expect(between[asked]?.runFolders).toEqual([]);
    expect(count(events, "ready")).toBe(1);
    // The turn is judged on the list before the run is told to be ready.
    const after = events.slice(events.indexOf(second as PodmanEvent)).filter((item) => item.event === "ready" || ["ps", "ls", "list"].includes(item.args[0] ?? ""));
    expect(after.findIndex((item) => item.event === "ready")).toBeGreaterThan(0);

    // A run that loses its place at every start: the starts count in the wait, not only the pauses between them.
    const crowded = await world({ plays: [{ rival }] });
    await writeLogin(crowded.config, 60 * MINUTE_MS);
    const busy = await start(crowded, 1, { settleMs: 1000, retryMs: 200, maxMs: 2000 });
    expect(busy.ok ? [] : codes(busy.problems)).toEqual(["CONTAINER_BUSY"]);
    // A start takes a second at least, so two seconds hold two more after the first; one that is under way may end.
    const starts = calls(await expectClean(crowded), "run").length;
    expect(starts).toBeGreaterThan(0);
    expect(starts).toBeLessThanOrEqual(4);
  });

  it("REQ-061/S-3/AC-6 names a kill for memory and a killed container, after one start each", async () => {
    for (const [exit, limit] of [[98, "RUN_MEMORY_LIMIT"], [137, "RUN_CONTAINER_KILLED"]] as const) {
      const place = await world({ plays: [{ exit }] });
      await writeLogin(place.config, 60 * MINUTE_MS);
      expect(await start(place), limit).toMatchObject({ ok: true, end: { left: false, limit } });
      expect(await place.podman.prompts()).toEqual([PROMPT]);
      expect(calls(await expectClean(place), "run")).toHaveLength(1);
    }

    // Killed between its report and the prompt, with every place free: that is no full house, so no second start.
    const early = await world({ plays: [{ killed: true }] });
    await writeLogin(early.config, 60 * MINUTE_MS);
    const ended = await start(early, 2, { settleMs: 100, retryMs: 100, maxMs: 1000 });
    expect(ended.ok ? [] : codes(ended.problems)).not.toContain("CONTAINER_BUSY");
    expect(calls(await expectClean(early), "run")).toHaveLength(1);
  });
});

/** Puts in `folder` a file that `rm` cannot remove. */
async function makeStuck(folder: string): Promise<void> {
  const closed = join(folder, "closed");
  await mkdir(closed);
  await writeFile(join(closed, "file"), "");
  await chmod(closed, 0o500);
  stuck.push(closed);
}

const WAIT = { settleMs: 100, retryMs: 100, maxMs: MINUTE_MS };

describe("REQ-061/S-3 a container run whose own folder or proxy fails", () => {
  it("REQ-061/S-3 canary: a proxy or a run folder that cannot be cleaned never hides the end of a run that got its prompt", async () => {
    const broken = (): Promise<void> => Promise.reject(Object.assign(new Error(ACCESS), { code: "EIO" }));
    const end = { code: 0, stdout: '{"type":"engine-line"}\n', left: false, limit: null };
    const cases = [
      [broken, ["CONTAINER_PROXY"]],
      [makeStuck, ["CONTAINER_LEFTOVER"]],
      [(folder: string): Promise<void> => makeStuck(folder).then(broken), ["CONTAINER_PROXY", "CONTAINER_LEFTOVER"]],
    ] as const;
    for (const [closing, expected] of cases) {
      const place = await world();
      await writeLogin(place.config, 60 * MINUTE_MS);
      const result = await start(place, 2, WAIT, { closing });
      const label = expected.join(", ");
      expect(result, label).toMatchObject({ ok: true, end });
      const cleanup = result.ok ? (result.cleanup ?? []) : [];
      expect(codes(cleanup), label).toEqual(expected);
      expect(JSON.stringify(cleanup)).not.toContain(ACCESS);
      expect(await place.podman.prompts()).toEqual([PROMPT]);
      // A run folder that is still there keeps the live file, so that the next start removes it.
      const folderLeft = expected.some((code) => code === "CONTAINER_LEFTOVER");
      expect(mayBeLeft(result), label).toBe(folderLeft);
      expect(await readdir(place.runtime)).toEqual(folderLeft ? [`fx-agent-${OWN}`] : []);
    }
  });

  it("REQ-061/S-3 canary: a clean-up that fails is added to a refusal, and a lost place is not asked again after it", async () => {
    const closing = (): Promise<void> => Promise.reject(new Error("closed twice"));
    const refused = await world({ plays: [{ probeFails: true }] });
    await writeLogin(refused.config, 60 * MINUTE_MS);
    const result = await start(refused, 2, WAIT, { closing });
    expect(result.ok ? [] : codes(result.problems)).toEqual(["CONTAINER_SANDBOX", "CONTAINER_PROXY"]);

    const labels = { "factory.run": OTHER, "factory.checkout": "/home/u/other", "factory.pid": String(process.pid), "factory.process-start": "" };
    const place = await world({}, () => [{ name: OTHER, state: "running", created: Date.now() - MINUTE_MS, labels, pid: null, exitCode: 0, leaves: true }]);
    await writeLogin(place.config, 60 * MINUTE_MS);
    const lost = await start(place, 1, WAIT, { closing });
    expect(lost.ok ? [] : codes(lost.problems)).toEqual(["CONTAINER_PROXY"]);
    expect(calls(await expectClean(place), "run")).toHaveLength(1);
  });

  it("REQ-061/S-3 canary: a run folder that cannot be filled refuses the run and is removed", async () => {
    const place = await world();
    await writeLogin(place.config, 60 * MINUTE_MS);
    // No file system takes a name of 300 characters.
    const result = await start(place, 2, WAIT, { home: `/${"h".repeat(300)}` });
    expect(result.ok ? [] : codes(result.problems)).toEqual(["CONTAINER_START"]);
    expect(result.ok ? "" : result.problems[0]?.message).toContain("ENAMETOOLONG");
    expect(place.proxies).toEqual([]);
    expect(calls(await expectClean(place), "run")).toEqual([]);
  });
});

describe("REQ-061/S-4 the allowlist of a container run", () => {
  it("REQ-061/S-4/AC-5 canary: a run with an empty or absent allowlist makes no folder, opens no proxy and calls no Podman", async () => {
    for (const egress of [["  egress: []"], []]) {
      const label = JSON.stringify(egress);
      const place = await world();
      await writeLogin(place.config, 60 * MINUTE_MS);
      const refused = await start(place, 2, WAIT, { egress });
      expect(refused.ok ? [] : codes(refused.problems), label).toEqual(["CONTAINER_EGRESS_EMPTY"]);
      // No call of Podman, no opening of the proxy and no `ready`.
      expect(await place.podman.events(), label).toEqual([]);
      expect(await readdir(place.runtime), label).toEqual([]);
    }
  });

  it("REQ-061/S-4/AC-5 gives the pairs of the list to the proxy and the address of the relay to the engine", async () => {
    const place = await world();
    await writeLogin(place.config, 60 * MINUTE_MS);
    const opened: unknown[] = [];
    const result = await start(place, 2, WAIT, { opening: (input) => opened.push(input) });
    expect(result).toMatchObject({ ok: true, end: { code: 0, limit: null } });
    expect(opened).toEqual([{ folder: join(place.runtime, `fx-agent-${OWN}`, "egress"), root: place.root, allow: [{ host: "api.anthropic.com", port: 443 }] }]);
    const call = calls(await expectClean(place), "run")[0]?.found?.call;
    for (const key of ["HTTPS_PROXY", "HTTP_PROXY"]) expect(call).toMatch(new RegExp(`"${key}":\\s*"http://127\\.0\\.0\\.1:3128/?"`));
    expect(call).toMatch(/"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC":\s*"1"/);
  });
});

/** The pid of a process that has ended. */
async function endedPid(): Promise<number> {
  const child = spawn(process.execPath, ["--version"], { stdio: "ignore" });
  await once(child, "exit");
  return child.pid ?? 0;
}

/** A checkout with the live file and the run folder of a dead container run, and three containers: the dead one, one of a live process and one of another checkout. */
async function deadWorld(plan: Partial<PodmanPlan> = {}): Promise<World> {
  const pid = await endedPid();
  // An empty start where the process table cannot be read, as in the macOS sandbox.
  const ownStart = (await readProcesses())?.find((row) => row.pid === process.pid)?.start ?? "";
  const container = (name: string, checkout: string, kernel: number, processStart: string, state: string): FakeContainer => ({
    name,
    state,
    created: Date.now() - MINUTE_MS,
    labels: { "factory.run": name, "factory.checkout": checkout, "factory.pid": String(kernel), "factory.process-start": processStart },
    pid: null,
    exitCode: 0,
  });
  const place = await world(plan, (root) => [
    container(DEAD, root, pid, DEAD_START, "exited"),
    container(ALIVE, root, process.pid, ownStart, "running"),
    container(OTHER, "/home/u/other", pid, DEAD_START, "running"),
  ]);
  expect(await writeLiveRun(place.root, liveRun(DEAD, pid, DEAD_START))).toEqual([]);
  for (const name of [DEAD, ALIVE]) await mkdir(join(place.runtime, `fx-agent-${name}`), { mode: 0o700 });
  return place;
}

function sweep({ root, podman, runtime }: World): Promise<Problem[]> {
  return sweepRuns(root, "direct", { podman: podman.bin, runtimeFolder: runtime });
}

describe("REQ-061/S-3 what a dead kernel left", () => {
  it("REQ-061/S-3/AC-7 removes the dead container of this checkout alone, and asks no Podman without a live file", async () => {
    const place = await deadWorld();
    expect(await sweep(place)).toEqual([]);
    expect(await place.podman.containers()).toEqual([ALIVE, OTHER].sort());
    const removals = calls(await place.podman.events(), "rm");
    expect(removals.length).toBeGreaterThan(0);
    for (const { args } of removals) expect(args.filter((item) => item.startsWith("fx-"))).toEqual([DEAD]);
    expect(await readdir(place.runtime)).toEqual([`fx-agent-${ALIVE}`]);
    expect(await readdir(join(place.root, ".fx", "live"))).toEqual([]);

    await writeFile(join(place.root, "..", "podman", "log.jsonl"), "");
    expect(await sweep(place)).toEqual([]);
    expect(await place.podman.events()).toEqual([]);
  });

  it("REQ-061/S-3/AC-7 canary: a container that stays after its removal refuses the run and keeps the live file", async () => {
    const place = await deadWorld({ stuck: true, plays: [{ probeFails: true }] });
    const problems = await sweep(place);
    expect(codes(problems)).toEqual(["CONTAINER_LEFTOVER"]);
    expect(problems[0]?.message).toContain(DEAD);
    expect(await readdir(join(place.root, ".fx", "live"))).toEqual([`${DEAD}.json`]);

    await writeLogin(place.config, 60 * MINUTE_MS);
    const refused = await start(place);
    expect(refused.ok ? [] : codes(refused.problems)).toEqual(["CONTAINER_SANDBOX", "CONTAINER_LEFTOVER"]);
    expect(await place.podman.prompts()).toEqual([""]);
  });

  it("REQ-061/S-3 canary: a run folder that stays after its removal refuses the run and keeps the live file", async () => {
    const place = await deadWorld();
    await makeStuck(join(place.runtime, `fx-agent-${DEAD}`));
    const problems = await sweep(place);
    expect(codes(problems)).toEqual(["CONTAINER_LEFTOVER"]);
    expect(problems[0]?.message).toContain(`fx-agent-${DEAD}`);
    expect(await place.podman.containers()).not.toContain(DEAD);
    expect(await readdir(join(place.root, ".fx", "live"))).toEqual([`${DEAD}.json`]);
  });

  it("REQ-061/S-3/AC-7 canary: a container list that cannot be read, an empty answer included, refuses the run and keeps the live file", async () => {
    for (const list of [{ output: "", code: 0 }, { output: '[{"', code: 0 }, { output: "[]", code: 125 }]) {
      const label = JSON.stringify(list);
      const place = await deadWorld({ list });
      const problems = await sweep(place);
      expect(codes(problems), label).toEqual(["CONTAINER_LEFTOVER"]);
      // The live file is what the message can name.
      expect(problems[0]?.message, label).toContain(DEAD);
      expect(await readdir(join(place.root, ".fx", "live")), label).toEqual([`${DEAD}.json`]);
    }
  });
});
