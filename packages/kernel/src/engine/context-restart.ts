import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { git } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { readProjectLevel } from "../spec/project.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { RAW_DIR } from "../measure/record.ts";
import { effectiveContextConfig, forceBounds, type ContextConfig } from "../story/context-config.ts";
import { buildHandoff } from "../story/context-handoff.ts";
import type { StepRecord } from "../story/steps.ts";
import type { AgentInput, ContextStop } from "./engine.ts";

type Json = Readonly<Record<string, unknown>>;

const UNAVAILABLE = "unavailable";

/** The configuration of a call: the one given, forced inside the bounds, else the project's with its last tuning. Problems are dropped. */
export async function contextConfigOf(input: AgentInput): Promise<ContextConfig> {
  if (input.context !== undefined) return forceBounds(input.context).config;
  const projectText = await readFile(join(input.root, ".factory", "project.yaml"), "utf8").catch(() => "");
  return effectiveContextConfig(projectText, await readSteps(input.root)).config;
}

/** Appends a `context_alert` step of the agent call `input`. */
export async function appendAlert(input: AgentInput, alert: string, detail: string): Promise<void> {
  const projectText = await readFile(join(input.root, ".factory", "project.yaml"), "utf8").catch(() => "");
  const record: StepRecord = {
    at: new Date().toISOString(),
    level: readProjectLevel(projectText) ?? "unknown",
    step: "context_alert",
    target: input.target,
    agent: input.agent,
    agent_step: input.step,
    alert,
    detail,
  };
  await appendStep(input.root, record);
}

/** Appends the `context_restart` step `n` of a call, for the stopped run `runId`. */
export async function appendRestart(input: AgentInput, runId: string, stop: ContextStop, n: number): Promise<void> {
  const projectText = await readFile(join(input.root, ".factory", "project.yaml"), "utf8").catch(() => "");
  const record: StepRecord = {
    at: new Date().toISOString(),
    level: readProjectLevel(projectText) ?? "unknown",
    step: "context_restart",
    target: input.target,
    agent: input.agent,
    agent_step: input.step,
    n,
    run_id: runId,
    size: stop.size,
    turn: stop.turn,
    band: stop.band,
  };
  await appendStep(input.root, record);
}

async function eventsOf(root: string, runId: string): Promise<Json[]> {
  const text = await readFile(join(root, `${RAW_DIR}${runId}.jsonl`), "utf8").catch(() => "");
  const events: Json[] = [];
  for (const line of text.split("\n")) {
    try {
      const event: unknown = JSON.parse(line);
      if (typeof event === "object" && event !== null && !Array.isArray(event)) events.push(event as Json);
    } catch {
      // Not an event.
    }
  }
  return events;
}

async function gitText(args: readonly string[], cwd: string): Promise<string> {
  const result = await git(args, cwd);
  return result.code === 0 ? result.stdout : UNAVAILABLE;
}

export type Handoff = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly problem: Problem };

/** The handoff of the runs `runIds` of a call, the last of which stopped with `stop`; a tampered worktree gives its problem. */
export async function readHandoff(input: AgentInput, runIds: readonly string[], stop: ContextStop, n: number): Promise<Handoff> {
  const events = (await Promise.all(runIds.map((runId) => eventsOf(input.root, runId)))).flat();
  try {
    const status = await gitText(["status", "--short", "--untracked-files=all"], input.workdir);
    const diffStat = await gitText(["diff", "--no-ext-diff", "--no-textconv", "--stat"], input.workdir);
    const text = buildHandoff({ events, stop: { turn: stop.turn, size: stop.size, band: stop.band, n }, worktree: { root: input.workdir, status, diffStat } });
    return { ok: true, text };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = /^(WORKTREE_GIT_TAMPERED|WORKTREE_NESTED_REPO)\b/.exec(message)?.[1];
    if (code === undefined) throw error;
    return { ok: false, problem: problem(code, message, 1) };
  }
}
