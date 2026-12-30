import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { jsonLines, SUCCESS_OUTPUT } from "./story-repo.ts";
import { repoRoot } from "./temp-workspace.ts";

/** REQ-083/S-1: the engine of verifications that run at once in one checkout. */

/** The line that ends the prompt of a run whose verdict file is not `.fx/verdict.yaml`. */
export const NAMED_PATH = /\nWrite the verdict to (\S+), not to \.fx\/verdict\.yaml\.\n?$/;

export interface EngineRun {
  /** The name of the run: a file of that name is made once its verdict is written. */
  readonly name: string;
  /** A text of the first line of its prompt. */
  readonly match: string;
  /** The files it waits for before it writes its verdict. */
  readonly after?: readonly string[];
  /** The verdict it writes; none when absent. */
  readonly verdict?: string;
  /** The files it waits for before it ends. */
  readonly until?: readonly string[];
  /** Milliseconds after which it goes on without the files of `until`; without it, a wait that is too long is an error. */
  readonly patienceMs?: number;
}

export interface EngineConfig {
  readonly version: string;
  readonly folder: string;
  readonly log: string;
  readonly output: string;
  readonly runs: readonly EngineRun[];
}

export interface EngineCall {
  readonly name: string;
  readonly pid: number;
  readonly args: readonly string[];
  readonly prompt: string;
  /** The path that the prompt named. */
  readonly path: string;
}

export interface VerdictEngine {
  readonly env: Readonly<Record<string, string>>;
  calls(): Promise<EngineCall[]>;
  /** Makes the file `name`, which a run may wait for. */
  mark(name: string): Promise<void>;
  /** Waits for the file `name`. */
  marked(name: string): Promise<void>;
}

/** Writes the engine in `dir`, a folder outside of the checkout. */
export async function verdictEngine(dir: string, runs: readonly EngineRun[]): Promise<VerdictEngine> {
  const folder = join(dir, "marks");
  await mkdir(folder, { recursive: true });
  const config: EngineConfig = { version: "2.1.307", folder, log: join(dir, "calls.jsonl"), output: SUCCESS_OUTPUT, runs };
  await writeFile(join(dir, "config.json"), JSON.stringify(config));
  const bin = join(dir, "claude");
  const script = join(repoRoot, "packages", "kernel", "test", "support", "verdict-engine-program.ts");
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "${join(dir, "config.json")}" "$@"\n`, { mode: 0o755 });
  return {
    env: { FX_CLAUDE_BIN: bin },
    calls: async () => (await jsonLines(dir, "calls.jsonl")) as unknown as EngineCall[],
    mark: (name) => writeFile(join(folder, name), ""),
    marked: async (name) => {
      const end = Date.now() + 60_000;
      while (!existsSync(join(folder, name))) {
        if (Date.now() > end) throw new Error(`the engine never made ${name}`);
        await sleep(20);
      }
    },
  };
}

/** The paths that the settings of a run let the agent write with this tool. */
export function writableWith(tool: "Write" | "Edit", args: readonly string[]): string[] {
  const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as { permissions?: { allow?: string[] } };
  return (settings.permissions?.allow ?? []).filter((rule) => rule.startsWith(`${tool}(`)).map((rule) => rule.slice(tool.length + 1, -1));
}
