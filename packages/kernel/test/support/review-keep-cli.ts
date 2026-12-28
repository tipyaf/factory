import { appendFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createReviewCommand } from "../../src/cli/commands/review.ts";
import type { ReviewPorts } from "../../src/loop/review-box.ts";
import { localPorts, type RunnerConfig } from "./review-run-cli.ts";

/**
 * REQ-069/S-1: `fx review` with a folder given for the kernel, and a box in a folder of this machine whose replay gives one
 * planned answer. Run as `node review-keep-cli.ts <config> <arguments>`.
 */

/** What the replay says of each proof; with `nothing`, the box cannot run it. */
export type ReplayAnswer = "gone" | "still there" | "cannot tell" | "nothing";

export interface KeepConfig extends RunnerConfig {
  readonly kernel: string;
  readonly answer: ReplayAnswer;
  /** Whether the command gets `--json`. */
  readonly json: boolean;
}

const EXITS = { gone: 0, "still there": 1, "cannot tell": null } as const;

if (import.meta.main) {
  const [file = "", ...args] = process.argv.slice(2);
  const config = JSON.parse(await readFile(file, "utf8")) as KeepConfig;
  const { answer, calls, json, kernel } = config;
  const ports: ReviewPorts = {
    ...(localPorts(config) as ReviewPorts),
    replay: (folder, replays) => {
      appendFileSync(calls, `${JSON.stringify({ folder, files: {}, replays })}\n`);
      if (answer === "nothing") return Promise.reject(new Error("the box does not answer"));
      return Promise.resolve(replays.map(() => ({ result: answer, exit: EXITS[answer], seconds: 0.1, output: "" })));
    },
  };
  const create: (ports: ReviewPorts, kernel: string) => ReturnType<typeof createReviewCommand> = createReviewCommand;
  process.exitCode = await create(ports, kernel).run({
    args,
    json,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
