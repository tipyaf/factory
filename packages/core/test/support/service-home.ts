/** `core service` as a real process, run from a copy of the installation whose `fx` is a small script that records its calls. */
import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { expect } from "vitest";
import { importPair, makeHome, record, statePath, type ImportedPair } from "./import-home.ts";
import { startOf } from "./process-start.ts";

const PROCESS_START = pathToFileURL(join(import.meta.dirname, "process-start.ts")).href;
const REPOSITORY = join(import.meta.dirname, "..", "..", "..", "..");
/** Between the end of a run and the next change: the service must first see that end. */
const SETTLE_MS = 2_000;

export interface Answer {
  readonly exit: number;
  readonly document: unknown;
}

export interface FxPlan {
  /** The answer of each run in turn; the last one is given again. */
  readonly answers: readonly Answer[];
  /** A run ends only once it is released or receives SIGTERM. */
  readonly hold?: boolean;
  readonly ignoreTerm?: boolean;
  /** What a run writes to its error output, one part after the other. */
  readonly errors?: readonly string[];
}

export interface FxEvent {
  readonly event: "start" | "end";
  readonly pid: number;
  /** Of a start only. */
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly actor?: string | null;
  readonly scheduledBy?: string | null;
  /** What `startOf` gives for the process: with the pid, it names the process. */
  readonly start?: string;
  /** Of an end only. */
  readonly by?: "itself" | "SIGTERM";
}

export interface ServiceHome extends ImportedPair {
  /** The root of the copied installation. */
  readonly installation: string;
  readonly control: string;
}

export interface Service {
  readonly child: ChildProcess;
  readonly pid: number;
  /** Both outputs, in the order of arrival. */
  readonly output: () => string;
  readonly ended: Promise<readonly [number | null, NodeJS.Signals | null]>;
  /** The service has ended and both outputs are read: nothing more can come from it. */
  readonly closed: () => boolean;
}

const homes: ServiceHome[] = [];
const services: Service[] = [];

/** The result of `fx schedule run --json`, as `scheduleDocument` of the kernel gives it. */
export function resultOf(change: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  return { outcome: "idle", started: [], ended: [], pausedUntil: null, plan: planOf([]), problems: [], ...change };
}

export function planOf(entries: readonly unknown[]): Readonly<Record<string, unknown>> {
  return { entries, start: [], deviations: [], delivered: [], ignored: [] };
}

export const IDLE: Answer = { exit: 0, document: resultOf() };

/** The script reads its data and its plan at each run. While another run lives, it refuses the lease as the real one does. */
const FX_SCRIPT = `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const { processStart, control, idle, refusal } = JSON.parse(readFileSync(new URL(import.meta.url + ".json"), "utf8"));
const { startOf } = await import(processStart);
const log = control + "/calls.jsonl";
const plan = JSON.parse(readFileSync(control + "/plan.json", "utf8"));
const events = existsSync(log) ? readFileSync(log, "utf8").trim().split("\\n").map((line) => JSON.parse(line)) : [];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const starts = events.filter(({ event }) => event === "start");
const held = starts.some(({ pid }) => !events.some((other) => other.event === "end" && other.pid === pid) && alive(pid));
const write = (entry) => { appendFileSync(log, JSON.stringify({ pid: process.pid, ...entry }) + "\\n"); };
const finish = (by, { exit, document }) => {
  process.stdout.write(JSON.stringify(document) + "\\n", () => { write({ event: "end", by }); process.exit(exit); });
};
let stopped = false;
process.on("SIGTERM", () => {
  if (plan.ignoreTerm || stopped) return;
  stopped = true;
  setTimeout(() => finish("SIGTERM", { exit: 0, document: { ...idle, outcome: "stopped" } }), 500);
});
write({ event: "start", args: process.argv.slice(2), cwd: process.cwd(), actor: process.env.FX_ACTOR ?? null, scheduledBy: process.env.FACTORY_SCHEDULED_BY ?? null, start: startOf(process.pid) });
if (held) finish("itself", { exit: 1, document: refusal });
else {
  (plan.errors ?? []).forEach((part, index) => setTimeout(() => process.stderr.write(part), index * 600));
  const answer = plan.answers[Math.min(starts.length, plan.answers.length - 1)];
  const look = () => {
    if (stopped) return;
    if (!plan.hold || existsSync(control + "/release")) finish("itself", answer);
    else setTimeout(look, 50);
  };
  look();
}
`;

function writeFxScript(script: string, control: string): void {
  const refusal = resultOf({ outcome: "refused", plan: null, problems: [{ code: "SCHEDULE_LOCK", message: "a scheduler is running", path: ".fx/scheduler/lock", line: 1 }] });
  writeFileSync(`${script}.json`, JSON.stringify({ processStart: PROCESS_START, control, idle: resultOf(), refusal }));
  writeFileSync(script, FX_SCRIPT);
}

/** The sources of both packages, the entry of the kernel and the lockfile; the only dependency they load is linked. */
function copyInstallation(installation: string, control: string): void {
  const copied = ["packages/core/src", "packages/core/package.json", "packages/kernel/src", "packages/kernel/bin", "packages/kernel/package.json", "package.json", "pnpm-lock.yaml"];
  for (const path of copied) cpSync(join(REPOSITORY, path), join(installation, path), { recursive: true });
  for (const name of ["core", "kernel"]) {
    const modules = join(installation, "packages", name, "node_modules");
    mkdirSync(modules);
    symlinkSync(realpathSync(join(REPOSITORY, "packages", name, "node_modules", "yaml")), join(modules, "yaml"));
  }
  const link = join(installation, "packages", "core", "node_modules", "@factory", "kernel");
  mkdirSync(dirname(link));
  symlinkSync(join(installation, "packages", "kernel"), link);
  writeFxScript(join(installation, "packages", "kernel", "bin", "fx.js"), control);
}

/** Two imported checkouts, and an installation whose `fx` follows the plan. */
export async function serviceHome(plan: FxPlan): Promise<ServiceHome> {
  const pair = await importPair(makeHome());
  const [installation, control] = [join(pair.home, "installation"), join(pair.home, "control")];
  const made = { ...pair, installation, control };
  homes.push(made);
  mkdirSync(control);
  writeFileSync(join(control, "plan.json"), JSON.stringify(plan));
  copyInstallation(installation, control);
  return made;
}

/** Starts `core service` with these arguments; the test itself can run inside an agent run, which the service refuses. */
export function startService(home: ServiceHome, args: readonly string[] = [home.one], env: Readonly<Record<string, string>> = {}): Service {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !["FX_AGENT_RUN", "FACTORY_SCHEDULED_BY", "FX_ACTOR"].includes(name)));
  const main = join(home.installation, "packages", "core", "src", "cli", "main.ts");
  const child = spawn(process.execPath, [main, "service", ...args], { cwd: home.home, env: { ...own, ...env, HOME: home.home }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk: Buffer) => { output += chunk.toString(); });
  const ended = new Promise<readonly [number | null, NodeJS.Signals | null]>((resolve) => child.once("exit", (code, signal) => { resolve([code, signal]); }));
  if (child.pid === undefined) throw new Error("the service did not start");
  let closed = false;
  child.once("close", () => { closed = true; });
  const service = { child, pid: child.pid, output: () => output, ended, closed: () => closed };
  services.push(service);
  return service;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** What `fx` recorded, in order. */
export function fxEvents(home: ServiceHome): FxEvent[] {
  const log = join(home.control, "calls.jsonl");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as FxEvent);
}

export function namesOf(home: ServiceHome): string[] {
  return fxEvents(home).map(({ event }) => event);
}

/**
 * Waits for what `check` expects, with no limit of duration (ADR-0076): it gives up when the service has ended and
 * `check` still fails. A wait on a time that the product promises gives that time in `promised`, and also gives up once
 * it has passed although the service lives. The output of the service is in the error.
 */
export async function soon(service: Service, check: () => void | Promise<void>, every = 100, promised = Infinity): Promise<void> {
  const until = performance.now() + promised;
  for (;;) {
    // Read before the check, so that one check runs after the end and one after the promised time.
    const last = service.closed();
    const late = performance.now() >= until;
    try {
      await check();
      return;
    } catch (error) {
      if (last) throw new Error(`the service ended and printed:\n${service.output()}`, { cause: error });
      if (late) throw new Error(`not within ${String(promised)} ms; the service still runs and printed:\n${service.output()}`, { cause: error });
    }
    await pause(every);
  }
}

/** Waits until `count` runs of `fx` started and ended, one after the other, and the service has seen the last end. */
export async function runsEnded(home: ServiceHome, service: Service, count: number): Promise<void> {
  const expected = Array.from({ length: count }, () => ["start", "end"]).flat();
  await soon(service, () => { expect(namesOf(home)).toEqual(expected); });
  await pause(SETTLE_MS);
}

/** Adds one sound record to the steps of a checkout, which the scheduler and the copy both follow. */
export function addRecord(checkout: string, note: string): void {
  appendFileSync(join(checkout, statePath("steps")), `${record(note)}\n`);
}

export function release(home: ServiceHome): void {
  writeFileSync(join(home.control, "release"), "");
}

export function linesWith(text: string, part: string): string[] {
  return text.split("\n").filter((line) => line.includes(part));
}

/** Kills each `fx` that recorded no end and still runs: a pid that has another start by now is not it, and is left alone. */
export function endLeftovers(events: readonly FxEvent[]): void {
  const over = new Set(events.filter(({ event }) => event === "end").map(({ pid }) => pid));
  for (const { pid, start } of events) if (!over.has(pid) && start !== undefined && startOf(pid) === start) process.kill(pid, "SIGKILL");
}

/** Ends every service and every `fx` that is left, then removes the homes. */
export async function cleanServices(): Promise<void> {
  for (const { child, ended } of services.splice(0)) {
    child.kill("SIGKILL");
    await ended;
  }
  for (const home of homes.splice(0)) {
    endLeftovers(fxEvents(home));
    rmSync(home.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
