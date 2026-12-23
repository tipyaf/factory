import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { containerProblems, PODMAN } from "../story/container.ts";
import type { LiveRun } from "../story/live-run.ts";
import type { RunnerKind, RunnerSettings } from "../story/runner-settings.ts";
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
  /** Called once, after every refusal and right before the engine starts. */
  readonly ready: () => Promise<void>;
  /** Masks the secrets of a text, with the rules of the run's prompt. */
  readonly mask: (text: string) => string;
}

export type EngineResult = { readonly ok: true; readonly end: ExecEnd } | { readonly ok: false; readonly problems: Problem[] };

export interface EngineStart {
  readonly kind: RunnerKind;
  start(call: EngineCall): Promise<EngineResult>;
}

export const directStart: EngineStart = {
  kind: "direct",
  async start(call) {
    await call.ready();
    const { command, args, cwd, stdin, env } = call.invocation;
    const { detached, reap, settings, onLine } = call;
    return { ok: true, end: await execute({ command, args, cwd, stdin, env, detached, reap, limits: settings, ...(onLine === undefined ? {} : { onLine }) }) };
  },
};

async function containerRefusals(call: EngineCall): Promise<Problem[]> {
  const path = resolve(call.workdir);
  const problems = containerProblems({
    platform: process.platform,
    podman: await toolFacts(PODMAN),
    checkout: await realpath(call.root),
    workdir: { path, real: await realpath(path).catch(() => null) },
  });
  return problems.length > 0 ? problems : [problem("CONTAINER_PROXY", "no proxy listens for this run", 1)];
}

export const containerStart: EngineStart = {
  kind: "container",
  start: async (call) => ({ ok: false, problems: await containerRefusals(call) }),
};

/** Deletes the live files of dead runs; returns only what refuses a run. */
export async function sweepRuns(root: string): Promise<Problem[]> {
  const { runs, problems } = await readLiveRuns(root);
  for (const { run, state } of runs) if (state === "dead") await removeLiveRun(root, run.name);
  return problems.filter((item) => item.code === "LIVE_FOLDER_UNSAFE");
}

/** Starts the engine the one way asked for, with a live file while it runs; never tries the other way. */
export async function startEngine(kind: RunnerKind, call: EngineCall): Promise<EngineResult> {
  const refusals = kind === "container" ? await containerRefusals(call) : [];
  if (refusals.length > 0) return { ok: false, problems: refusals };
  const swept = await sweepRuns(call.root);
  if (swept.length > 0) return { ok: false, problems: swept };
  const unwritten = await writeLiveRun(call.root, call.run);
  if (unwritten.length > 0) return { ok: false, problems: unwritten };
  try {
    return await (kind === "container" ? containerStart : directStart).start(call);
  } finally {
    await removeLiveRun(call.root, call.run.name);
  }
}
