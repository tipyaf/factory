import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import type { AgentInput, AgentResult } from "../engine/engine.ts";
import { takeLock, type HeldLock } from "../state/held-lock.ts";
import { promptForVerdictPath, verdictPath } from "../story/verdict-path.ts";

/** The first verdict file that no other verification holds: nothing waits. */
async function claim(root: string): Promise<{ readonly path: string; readonly held: HeldLock }> {
  for (let nth = 1; ; nth++) {
    const path = verdictPath(nth);
    const held = await takeLock(root, basename(path), 0);
    if (held !== undefined) return { path, held };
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
export async function runVerdict(input: Omit<AgentInput, "writablePaths">): Promise<VerdictRun> {
  const { path, held } = await claim(input.root);
  try {
    const file = join(input.root, path);
    await rm(file, { force: true });
    const run = await runAgent({ ...input, prompt: promptForVerdictPath(input.prompt, path), writablePaths: [path] });
    const text = await nodeFs.readText(file);
    await rm(file, { force: true });
    return { path, run, text };
  } finally {
    held.release();
  }
}
