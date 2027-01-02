import { readFileSync } from "node:fs";
import { readWorld } from "../../src/loop/schedule-state.ts";
import type { Child, ChildExit, Ports, RunOptions } from "../../src/story/schedule-stop.ts";
import { LEASE, unreadTable, type Clock, type Hooks } from "./schedule-lease.ts";
import { gateLine, put, stepLine, text } from "./schedule-state.ts";
import { commitOnto, setBranch } from "./state-branch.ts";
import { addRequest } from "./schedule-world.ts";
import { appendLine, fx, git, jsonLines, MAIN, type StoryRepo, withStoryRepo } from "./story-repo.ts";

/** REQ-033/S-9: the fake ports of `runSchedule` and the repositories its loop runs on. */

export const GATES = ".factory/state/gates.jsonl";
export const STEPS = ".factory/state/steps.jsonl";
export const RUNS = ".factory/state/runs.jsonl";
export const PROJECT = ".factory/project.yaml";
export const BACKLOG = ".factory/backlog.yaml";
export const CHILDREN = ".fx/scheduler/children.json";
export const COMMANDS = ".fx/scheduler/commands";
export const MARKER = ".fx/scheduler/stop";
/** Where the output of the children goes (REQ-074/S-3). */
export const OUTPUT = ".fx/scheduler/output";

/** A clock an hour ahead of the records `withStoryRepo`'s gates wrote, a multiple of 1 000. */
export function startClock(): Clock {
  return { now: Math.ceil((Date.now() + 3_600_000) / 1000) * 1000 };
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** Rewrites the `at` of every record of `path` to an hour before now, leaving the rest of each record as it is: a real scheduler then defers nothing. */
export async function age(root: string, path: string): Promise<void> {
  const records = await jsonLines(root, path);
  if (records.length === 0) return;
  const at = iso(Date.now() - 3_600_000);
  await put(root, path, records.map((record) => JSON.stringify({ ...record, at })).join("\n") + "\n");
}

/** The stories of the fixture requests: REQ-010 has two, the others one. */
export function storiesOf(request: string): string[] {
  return request === "REQ-010" ? ["S-1", "S-2"] : ["S-1"];
}

function checklist(request: string): string {
  const items = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
  return [
    "format: 1",
    "stage: specs",
    `target: ${request}/S-1`,
    "items:",
    ...items.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: .factory/requests/${request}/stories/S-1.md#AC-1`]),
    "",
  ].join("\n");
}

export interface RunRepoOptions {
  /** Requests added beside REQ-010, each with one story whose `specs` gate passes (ready for `build`). */
  readonly others?: readonly string[];
  /** `scheduler.max_parallel` of `project.yaml`; 1 when absent, so that only a test that asks for it runs units side by side. */
  readonly ceiling?: number;
  /** Lines under `cost_caps:` of `project.yaml` (`["  request: 5"]`). */
  readonly caps?: readonly string[];
}

/**
 * `withStoryRepo` (REQ-010 ready for `build`) with the other requests, each ready for `build` with a footprint of its own
 * (`packages/kernel/src/<id>.ts`, disjoint from REQ-010's and from each other's), the ceiling and the caps, committed.
 */
export async function withRunRepo(fn: (repo: StoryRepo) => Promise<void>, options: RunRepoOptions = {}): Promise<void> {
  await withStoryRepo(async (repo) => {
    for (const request of options.others ?? []) {
      await addRequest(repo.root, request, `packages/kernel/src/${request.toLowerCase()}.ts`);
      const requestPath = `.factory/requests/${request}/request.md`;
      await put(repo.root, requestPath, (await text(repo.root, requestPath)).replace("\n- S-2 — Square", ""));
      await put(repo.root, `.factory/requests/${request}/checklists/specs-S-1.yaml`, checklist(request));
      const gate = await fx(["gate", "specs", `${request}/S-1`], repo.root);
      if (gate.code !== 0) throw new Error(`specs gate for ${request}/S-1 failed: ${gate.stdout}${gate.stderr}`);
    }
    let project = await text(repo.root, PROJECT);
    project += `scheduler:\n  max_parallel: ${String(options.ceiling ?? 1)}\n`;
    if (options.caps !== undefined) project += `cost_caps:\n${options.caps.join("\n")}\n`;
    await put(repo.root, PROJECT, project);
    await git(["add", "-A"], repo.root);
    await git(["commit", "-q", "--allow-empty", "-m", "requests"], repo.root);
    await fn(repo);
  });
}

/** The effect of a build: a commit on the request's integration branch (ahead of `main`, so it is not delivered) and every story landed. */
export async function landOnBranch(root: string, request: string): Promise<void> {
  const main = await git(["rev-parse", "refs/heads/main"], root);
  const commit = await commitOnto(root, main, { [`packages/kernel/src/${request.toLowerCase()}.ts`]: "export const built = true;\n" }, `build ${request}`);
  await setBranch(root, `fx/${request}/integration`, commit);
  for (const id of storiesOf(request)) await appendLine(root, STEPS, stepLine(`${request}/${id}`, "landed"));
}

/** The effect of an acceptance that passes: a check of the request at the head of its integration branch, and its `acceptance` gate record. */
export async function acceptAtHead(root: string, request: string): Promise<void> {
  const head = await git(["rev-parse", `refs/heads/fx/${request}/integration`], root);
  await appendLine(root, STEPS, stepLine(request, "request_checked", { result: "pass", head }));
  await appendLine(root, GATES, gateLine("acceptance", request, "pass"));
}

/** The effect of a stage that moves a request to `pr` (it then waits with `needs-open-pr`): built, and accepted at its head. */
export async function toPr(root: string, request: string): Promise<void> {
  await landOnBranch(root, request);
  await acceptAtHead(root, request);
}

/** A run record of `cost` spent on `target` (the shape of `runs.jsonl`). */
export function runRecord(target: string, cost: number, at: string): Record<string, unknown> {
  return {
    run_id: "run-20261207T100000000Z-0000",
    at,
    level: "L0",
    target,
    step: "red",
    agent: "test-author",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    requested_model: null,
    effort: null,
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
    duration_ms: 1000,
    turns: 1,
    cost_reported: null,
    cost_computed: cost,
    status: "success",
    raw_ref: ".factory/state/raw/run-20261207T100000000Z-0000.jsonl",
  };
}

/** The `scheduled` and `schedule_ended` records of `steps.jsonl`, in file order. */
export async function scheduleRecords(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "scheduled" || record["step"] === "schedule_ended");
}

/** What the world says of a request's block (S-3's `requestHold`, read by S-8's `readWorld`). */
export async function blockedOf(root: string, request: string, clock: Clock): Promise<string | undefined> {
  const world = await readWorld(root, () => iso(clock.now));
  const found = world.requests.find((item) => item.request === request);
  if (found === undefined) throw new Error(`no ${request} in the world: ${JSON.stringify(world.problems)}`);
  return found.blocked;
}

/** The parsed `children.json`, or `undefined` when there is none. */
export function childrenNow(root: string): { token: string; children: Record<string, unknown>[] } | undefined {
  try {
    return JSON.parse(readFileSync(`${root}/${CHILDREN}`, "utf8")) as { token: string; children: Record<string, unknown>[] };
  } catch {
    return undefined;
  }
}

export function leaseToken(root: string): string {
  return (JSON.parse(readFileSync(`${root}/${LEASE}`, "utf8")) as { token: string }).token;
}

/** A child the test ends: `end` applies the effect, then resolves `wait()` with the exit. */
export interface FakeChild extends Child {
  readonly pid: number;
  readonly call: SpawnCall;
  readonly ended: boolean;
  end(exit: Partial<ChildExit>, effect?: () => Promise<void>): void;
}

export interface SpawnCall {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  /** The clock when `spawn` was called. */
  readonly at: number;
  readonly pid: number;
  /** The token of the lease file when `spawn` was called. */
  readonly token: string;
  /** `children.json` when `spawn` was called, and when the child ended. */
  readonly childrenAtSpawn: ReturnType<typeof childrenNow>;
  childrenAtEnd?: ReturnType<typeof childrenNow>;
  /** The clock when the child ended. */
  endedAt?: number;
}

export interface FakeOptions {
  /** Called for each spawn, with the child to end (now or later). */
  readonly onSpawn: (child: FakeChild, harness: Harness) => void;
  /** Called after each `killGroup` call is recorded. */
  readonly onKill?: (pid: number, signal: string, child: FakeChild | undefined, harness: Harness) => void;
  /** Called after each `sleep` has moved the clock. */
  readonly onSleep?: (harness: Harness) => void;
  readonly childAlive?: (pid: number) => boolean;
  readonly hooks?: Partial<Hooks>;
  readonly clock?: Clock;
}

export interface Harness {
  readonly root: string;
  readonly clock: Clock;
  readonly ports: Ports;
  readonly lines: string[];
  readonly print: (line: string) => void;
  readonly spawns: SpawnCall[];
  readonly children: FakeChild[];
  readonly sleeps: { readonly ms: number; readonly at: number }[];
  readonly kills: { readonly pid: number; readonly signal: string; readonly at: number }[];
  /** Calls the handlers given to the `signals` port. */
  signal(name: string): void;
  /** The arguments of `runSchedule` other than the root, ports and print. */
  options(extra?: Partial<RunOptions>): RunOptions;
}

let nextPid = 71_000;

/** Ports that never wait, never signal and never spawn: `sleep` moves the clock, `spawn` hands the test a child to end. */
export function fakePorts(root: string, options: FakeOptions): Harness {
  const clock = options.clock ?? startClock();
  const handlers = new Set<(signal: string) => void>();
  const lines: string[] = [];
  const spawns: SpawnCall[] = [];
  const children: FakeChild[] = [];
  const sleeps: { ms: number; at: number }[] = [];
  const kills: { pid: number; signal: string; at: number }[] = [];
  const byPid = new Map<number, FakeChild>();
  const isAlive = options.hooks?.isAlive ?? (() => true);
  // The pids are not real: the table of this machine must not answer for them.
  const facts = unreadTable(isAlive);
  const hooks: Hooks = { now: () => clock.now, pid: () => process.pid, host: () => "h1", isAlive, flagSupported: () => true, facts, ...options.hooks };

  function makeChild(call: SpawnCall): FakeChild {
    let resolve: (exit: ChildExit) => void = () => undefined;
    const done = new Promise<ChildExit>((settle) => {
      resolve = settle;
    });
    let ended = false;
    return {
      pid: call.pid,
      call,
      get ended() {
        return ended;
      },
      wait: () => done,
      end(exit, effect) {
        if (ended) return;
        ended = true;
        void (async () => {
          // The loop adds the child to `children.json` right after `spawn` returns: give it up to a second to do so.
          for (let i = 0; i < 100 && !(childrenNow(root)?.children ?? []).some((entry) => entry["pid"] === call.pid); i += 1) {
            await new Promise<void>((settle) => setTimeout(settle, 10));
          }
          if (effect !== undefined) await effect();
          call.childrenAtEnd = childrenNow(root);
          call.endedAt = clock.now;
          resolve({ exit: null, signal: null, stdout: "", stderr: "", ...exit });
        })();
      },
    };
  }

  const harness: Harness = {
    root,
    clock,
    lines,
    print: (line) => {
      lines.push(line);
    },
    spawns,
    children,
    sleeps,
    kills,
    signal(name) {
      for (const handler of [...handlers]) handler(name);
    },
    options: (extra = {}) => ({ openPr: false, wait: false, maxStarts: 20, ...extra }),
    ports: {
      now: () => clock.now,
      async sleep(ms) {
        sleeps.push({ ms, at: clock.now });
        clock.now += ms;
        options.onSleep?.(harness);
        await new Promise<void>((settle) => setImmediate(settle));
      },
      entry: { execPath: process.execPath, script: MAIN },
      spawn(input) {
        nextPid += 1;
        const call: SpawnCall = {
          argv: [...input.argv],
          env: { ...input.env },
          cwd: input.cwd,
          at: clock.now,
          pid: nextPid,
          token: leaseToken(root),
          childrenAtSpawn: childrenNow(root),
        };
        spawns.push(call);
        const child = makeChild(call);
        children.push(child);
        byPid.set(call.pid, child);
        options.onSpawn(child, harness);
        return child;
      },
      killGroup(pid, signal) {
        kills.push({ pid, signal, at: clock.now });
        options.onKill?.(pid, signal, byPid.get(pid), harness);
      },
      childAlive: options.childAlive ?? (() => false),
      hooks,
      signals(handler) {
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
    },
  };
  return harness;
}

/** The request a stage command belongs to: the third argument, before any `/S-n`. */
export function requestOf(argv: readonly string[]): string {
  return (argv[2] ?? "").split("/")[0] ?? "";
}
