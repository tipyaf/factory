import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { vi } from "vitest";
import type { CommandResult } from "../../src/loop/sandboxed.ts";
import { withoutTestChecks } from "./story-repo.ts";
import { repoRoot } from "./temp-workspace.ts";

/**
 * REQ-081/S-2: notes each sandboxed command and each agent run of the test's own process, then runs it. A test imports
 * this file before any module of `src/loop`, so that they all get the wrapped functions.
 */

export interface NotedCommand {
  readonly kind: "command";
  /** The command with all its arguments. */
  readonly line: string;
  output: string;
}

export interface NotedAgent {
  readonly kind: "agent";
  readonly agent: string;
  readonly prompt: string;
  /** When the run ended, in milliseconds; 0 while it runs. */
  endedAt: number;
}

/** Every call since the last `forgetCalls`, in order. */
export const calls: (NotedCommand | NotedAgent)[] = [];

interface Hooks {
  /** Runs before each command, once it is noted. */
  before: ((command: NotedCommand) => Promise<void> | void) | undefined;
  /** The sandbox refuses a command that holds this text. */
  refused: string | undefined;
}

export const hooks: Hooks = { before: undefined, refused: undefined };

export function forgetCalls(): void {
  calls.length = 0;
  hooks.before = undefined;
  hooks.refused = undefined;
}

vi.mock("../../src/loop/sandboxed.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/loop/sandboxed.ts")>();
  const runSandboxed: typeof real.runSandboxed = async (line, extraArgs, worktree, options): Promise<CommandResult> => {
    const noted: NotedCommand = { kind: "command", line: [line, ...extraArgs].join(" "), output: "" };
    calls.push(noted);
    await hooks.before?.(noted);
    // The sandbox refuses a command that has no main checkout, on every platform.
    const refused = hooks.refused !== undefined && noted.line.includes(hooks.refused);
    const result = await real.runSandboxed(line, extraArgs, worktree, refused ? { ...options, root: "" } : options);
    noted.output = result.output;
    return result;
  };
  return { ...real, runSandboxed };
});

vi.mock("../../src/engine/claude-code.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/engine/claude-code.ts")>();
  const runAgent: typeof real.runAgent = async (input) => {
    const noted: NotedAgent = { kind: "agent", agent: input.agent, prompt: input.prompt, endedAt: 0 };
    calls.push(noted);
    const result = await real.runAgent(input);
    noted.endedAt = Date.now();
    return result;
  };
  return { ...real, runAgent };
});

/** The noted commands that hold `text`, from the call `from` on. */
export function commandsWith(text: string, from = 0): NotedCommand[] {
  return calls.slice(from).filter((call) => call.kind === "command").filter((call) => call.line.includes(text));
}

export const PROFILE = ".factory/profiles/node-ts.yaml";

/** The stack profile of the small project, with one more rule that runs `check`. */
export async function profileWithRule(check: string): Promise<string> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8"));
  const changed = profile.replace("rules:\n", `rules:\n  - { id: TST-999, check: ${JSON.stringify(check)} }\n`);
  if (changed === profile) throw new Error("the profile has no rules");
  return changed;
}
