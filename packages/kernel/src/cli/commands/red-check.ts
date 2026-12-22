import { join } from "node:path";
import { redPrecheck } from "../../loop/red.ts";
import { QUESTION_FILE } from "../../loop/question.ts";
import { openStory } from "../../loop/story-context.ts";
import { exists } from "../../loop/util.ts";
import { parseRedCheckArgs, RED_CHECK_USAGE, stopHookWantsCheck } from "../../story/red-check.ts";
import { problemLines } from "../../story/prompts.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString("utf8");
}

/** The Stop hook: exit 2 with the problems on stderr, or exit 0 and nothing printed, whatever goes wrong. */
async function stopHook(args: readonly string[]): Promise<{ readonly code: number; readonly lines: string }> {
  const silent = { code: EXIT.ok, lines: "" };
  try {
    const parsed = parseRedCheckArgs(args);
    if (!parsed.ok || !stopHookWantsCheck(await readStdin())) return silent;
    const story = await openStory(parsed.root, parsed.target);
    if (Array.isArray(story) || (await exists(join(story.names.worktree, QUESTION_FILE)))) return silent;
    const problems = await redPrecheck(story);
    return problems.length === 0 ? silent : { code: 2, lines: problemLines(problems).join("\n") + "\n" };
  } catch {
    return silent;
  }
}

async function check(context: CommandContext, root: string, target: string): Promise<number> {
  const story = await openStory(root, target);
  if (Array.isArray(story)) {
    context.stderr(story.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.usage;
  }
  const problems = await redPrecheck(story);
  if (problems.length === 0) return EXIT.ok;
  context.stdout(problemLines(problems).join("\n") + "\n");
  return EXIT.problems;
}

/** `fx red-check` (REQ-050/S-1): the lint and type problems the kernel refuses in the red's test files. */
export const redCheckCommand: Command = {
  name: "red-check",
  summary: "Show the lint and type problems the kernel refuses in the red tests: red-check <REQ-nnn/S-n> --root <main checkout> [--stop-hook]",
  async run(context) {
    if (context.args.includes("--stop-hook")) {
      const result = await stopHook(context.args);
      if (result.lines !== "") context.stderr(result.lines);
      return result.code;
    }
    const parsed = parseRedCheckArgs(context.args);
    if (!parsed.ok) {
      context.stderr(RED_CHECK_USAGE);
      return EXIT.usage;
    }
    return check(context, parsed.root, parsed.target);
  },
};
