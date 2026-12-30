import { writeFileSync } from "node:fs";
import { realpath, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import type { AgentInput, AgentResult } from "../engine/engine.ts";
import { takeLock, type HeldLock } from "../state/held-lock.ts";
import { markedPid, markName } from "../story/lock-mark.ts";
import { promptForVerdictPath, verdictPath } from "../story/verdict-path.ts";

function running(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface Claim {
  readonly path: string;
  readonly held: HeldLock;
  /** Holds the process ID of the engine that may write the file. */
  readonly mark: string;
}

/** The first verdict file that no verification holds, nor the engine of a killed one: nothing waits. */
async function claim(root: string): Promise<Claim> {
  const real = await realpath(root);
  for (let nth = 1; ; nth++) {
    const path = verdictPath(nth);
    const held = await takeLock(root, basename(path), 0);
    if (held === undefined) continue;
    const mark = join(held.folder, markName(real, basename(path)));
    if (!running(markedPid((await nodeFs.readText(mark)) ?? ""))) return { path, held, mark };
    held.release();
  }
}

export interface VerdictRun {
  /** The verdict file the run could write. */
  readonly path: string;
  readonly run: AgentResult;
  /** What the run wrote there; undefined when nothing. */
  readonly text: string | undefined;
}

/** One verifier run with a verdict file of its own, removed before the run and once read. */
export async function runVerdict(input: Omit<AgentInput, "writablePaths" | "onSpawn">): Promise<VerdictRun> {
  const { path, held, mark } = await claim(input.root);
  try {
    const file = join(input.root, path);
    await rm(file, { force: true });
    const run = await runAgent({ ...input, prompt: promptForVerdictPath(input.prompt, path), writablePaths: [path], onSpawn: (pid) => { writeFileSync(mark, String(pid)); } });
    const text = await nodeFs.readText(file);
    await rm(file, { force: true });
    await rm(mark, { force: true });
    return { path, run, text };
  } finally {
    held.release();
  }
}
