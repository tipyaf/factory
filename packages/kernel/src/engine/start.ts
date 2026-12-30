import { lstat, realpath } from "node:fs/promises";
import { totalmem } from "node:os";
import { resolve } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { containerProblems, leftovers, PODMAN, type ContainerFacts, type PathFacts } from "../story/container.ts";
import type { LiveRun } from "../story/live-run.ts";
import type { RunnerKind, RunnerSettings } from "../story/runner-settings.ts";
import { folderLeft, kernelStates, listContainers, programPath, removeContainer, runContainer, userRuntimeFolder } from "./container.ts";
import { removeRunFolder } from "./container-root.ts";
import { openEgress } from "./egress-proxy.ts";
import type { Invocation } from "./invocation.ts";
import { readLiveRuns, removeLiveRun, writeLiveRun } from "./live-files.ts";
import { execute, type ExecEnd } from "./process.ts";
import { toolFacts } from "./sandbox-paths.ts";

export interface EngineCall {
  readonly run: LiveRun;
  readonly root: string;
  readonly workdir: string;
  readonly invocation: Invocation;
  readonly readablePaths: readonly string[];
  readonly protectedPaths: readonly string[];
  readonly settings: RunnerSettings;
  readonly detached: boolean;
  readonly reap: boolean;
  readonly onLine?: (line: string) => boolean;
  readonly onSpawn?: (pid: number) => void;
  /** Called once, after every refusal and right before the engine starts. */
  readonly ready: () => Promise<void>;
  /** Masks the secrets of a text, with the rules of the run's prompt. */
  readonly mask: (text: string) => string;
}

/** `cleanup`: what failed after the end of the run, which holds all the same. */
export type EngineResult = { readonly ok: true; readonly end: ExecEnd; readonly cleanup?: readonly Problem[] } | { readonly ok: false; readonly problems: Problem[] };

export interface EngineStart {
  readonly kind: RunnerKind;
  start(call: EngineCall): Promise<EngineResult>;
}

export const directStart: EngineStart = {
  kind: "direct",
  async start(call) {
    await call.ready();
    const { command, args, cwd, stdin, env } = call.invocation;
    const { detached, reap, settings, onLine, onSpawn } = call;
    return { ok: true, end: await execute({ command, args, cwd, stdin, env, detached, reap, limits: settings, ...(onLine === undefined ? {} : { onLine }), ...(onSpawn === undefined ? {} : { onSpawn }) }) };
  },
};

async function pathFacts(path: string): Promise<PathFacts> {
  return { path, real: await realpath(path).catch(() => null) };
}

async function runtimeFacts(): Promise<NonNullable<ContainerFacts["runtimeFolder"]> | null> {
  const info = await lstat(userRuntimeFolder()).catch(() => null);
  return info === null ? null : { uid: info.uid, mode: info.mode, folder: info.isDirectory() };
}

async function containerRefusals(call: EngineCall): Promise<Problem[]> {
  return containerProblems({
    platform: process.platform,
    podman: await toolFacts(PODMAN),
    checkout: await realpath(call.root),
    workdir: await pathFacts(resolve(call.workdir)),
    uid: process.getuid?.() ?? 0,
    runtimeFolder: await runtimeFacts(),
    programs: await Promise.all([await programPath(call.invocation), process.execPath].map(pathFacts)),
    readablePaths: await Promise.all(call.readablePaths.map(pathFacts)),
    protectedPaths: await Promise.all(call.protectedPaths.map(pathFacts)),
    machineMemory: totalmem(),
    container: call.settings.container,
  });
}

export const containerStart: EngineStart = {
  kind: "container",
  start: (call) => runContainer(call, { egress: openEgress }),
};

export interface SweepPorts {
  readonly podman?: string;
  readonly runtimeFolder?: string;
}

/** Removes what dead runs of this checkout left, then their live files; returns only what refuses a run. */
export async function sweepRuns(root: string, kind: RunnerKind, ports: SweepPorts = {}): Promise<Problem[]> {
  const { runs, problems } = await readLiveRuns(root);
  const unsafe = problems.filter((item) => item.code === "LIVE_FOLDER_UNSAFE");
  if (unsafe.length > 0) return unsafe;
  const dead = runs.filter((item) => item.state === "dead").map((item) => item.run);
  const containerRuns = dead.filter((run) => run.runner === "container").map((run) => run.name);
  for (const run of dead) if (run.runner !== "container") await removeLiveRun(root, run.name);
  if (kind !== "container" && containerRuns.length === 0) return [];

  const bin = ports.podman ?? PODMAN;
  const checkout = await realpath(root);
  const label = `factory.checkout=${checkout}`;
  const unreadable = (): Problem[] => {
    const files = containerRuns.map((name) => `.fx/live/${name}.json`).join(", ");
    return [problem("CONTAINER_LEFTOVER", `the list of containers cannot be read${files === "" ? "" : `; left for the next run: ${files}`}`, 1)];
  };
  const before = await listContainers(bin, label);
  if (before === null) return unreadable();
  const gone = leftovers(before, checkout, await kernelStates());
  for (const name of gone) await removeContainer(bin, name);
  const after = gone.length === 0 ? before : await listContainers(bin, label);
  if (after === null) return unreadable();
  const stuck = gone.filter((name) => after.some((item) => item.name === name));
  const left = stuck.map((name) => problem("CONTAINER_LEFTOVER", `the container ${name} is still there after its removal`, 1));
  const runtime = ports.runtimeFolder ?? userRuntimeFolder();
  for (const name of new Set([...gone, ...containerRuns])) {
    if (stuck.includes(name)) continue;
    try {
      await removeRunFolder(runtime, name);
    } catch (error) {
      left.push(folderLeft(runtime, name, error));
      continue;
    }
    await removeLiveRun(root, name);
  }
  return left;
}

/** True when a container or its run folder may be left: the live file then makes the next run remove it. */
export function mayBeLeft(result: EngineResult): boolean {
  const problems = result.ok ? (result.cleanup ?? []) : result.problems;
  return (result.ok && result.end.left) || problems.some((item) => item.code === "CONTAINER_LEFTOVER");
}

/** Starts the engine the one way asked for, with a live file while it runs; never tries the other way. */
export async function startEngine(kind: RunnerKind, call: EngineCall): Promise<EngineResult> {
  const refusals = kind === "container" ? await containerRefusals(call) : [];
  if (refusals.length > 0) return { ok: false, problems: refusals };
  const swept = await sweepRuns(call.root, kind);
  if (swept.length > 0) return { ok: false, problems: swept };
  const unwritten = await writeLiveRun(call.root, call.run);
  if (unwritten.length > 0) return { ok: false, problems: unwritten };
  let keep = false;
  try {
    const result = await (kind === "container" ? containerStart : directStart).start(call);
    keep = kind === "container" && mayBeLeft(result);
    return result;
  } finally {
    if (!keep) await removeLiveRun(call.root, call.run.name);
  }
}
