import { TARGET } from "../../gate/checklist.ts";
import { arbitrateStep } from "../../loop/arbitrate.ts";
import { fixStep } from "../../loop/fix.ts";
import { greenStep } from "../../loop/green.ts";
import { landStep } from "../../loop/land.ts";
import { reviewStep } from "../../loop/review.ts";
import { redStep } from "../../loop/red.ts";
import { retryStory, runStory, storyStatus } from "../../loop/run.ts";
import { startStory, type Clock, type StepOutcome } from "../../loop/start.ts";
import { parseReasonAndCause } from "../../gate/override.ts";
import { openStory, type StoryContext } from "../../loop/story-context.ts";
import { problem } from "../../spec/common.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = ["usage: fx story start|red|green|land|arbitrate|review|fix|run|status <REQ-nnn/S-n>", '       fx story retry <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel', ""].join("\n");

type Step = (story: StoryContext, clock: Clock) => Promise<StepOutcome>;

/** The steps a test-only story does not have. */
const CODE_ONLY = new Set(["green", "review", "fix"]);

const systemClock: Clock = () => new Date().toISOString();

const STEPS: Readonly<Record<string, Step>> = {
  start: startStory,
  red: redStep,
  green: greenStep,
  land: landStep,
  arbitrate: arbitrateStep,
  review: reviewStep,
  fix: fixStep,
};

function print(context: CommandContext, name: string, target: string, outcome: StepOutcome): void {
  if (context.json) {
    context.stdout(JSON.stringify({ step: name, target, ...outcome }) + "\n");
  } else if (outcome.ok) {
    context.stdout(`${name} ${target}: done (${outcome.detail})\n`);
  } else {
    context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join("") + `${name} ${target}: failed\n`);
  }
}

function report(context: CommandContext, name: string, target: string, outcome: StepOutcome): number {
  print(context, name, target, outcome);
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

async function run(context: CommandContext, story: StoryContext): Promise<number> {
  const result = await runStory(story, systemClock);
  if (result.landed) {
    context.stdout(context.json ? JSON.stringify({ step: "run", target: story.target, ok: true, detail: "already landed" }) + "\n" : `run ${story.target}: already landed\n`);
  }
  for (const entry of result.entries) {
    if ("outcome" in entry) print(context, entry.name, story.target, entry.outcome);
    else if (context.json) context.stdout(JSON.stringify({ step: entry.name, target: story.target, skipped: entry.skipped }) + "\n");
    else context.stdout(`${entry.name} ${story.target}: skipped (${entry.skipped})\n`);
  }
  return result.ok ? EXIT.ok : EXIT.problems;
}

function valid(name: string, target: string | undefined, rest: readonly string[]): target is string {
  if (target === undefined || !TARGET.test(target)) return false;
  if (name === "retry") return parseReasonAndCause(rest) !== undefined;
  return rest.length === 0 && (name in STEPS || name === "run" || name === "status");
}

/** `fx story <step> <target>`, `fx story run|status <target>` and `fx story retry` (REQ-004). */
export const storyCommand: Command = {
  name: "story",
  summary: "Run the story loop: story start|red|green|land|review|fix|run|status|retry <REQ-nnn/S-n>",
  async run(context) {
    const [name = "", target, ...rest] = context.args;
    if (!valid(name, target, rest)) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const story = await openStory(root, target);
    if (Array.isArray(story)) return report(context, name, target, { ok: false, problems: story });
    if (name === "run") return run(context, story);
    if (name === "retry") return report(context, name, target, await retryStory(story, parseReasonAndCause(rest)?.reason ?? "", parseReasonAndCause(rest)?.cause ?? "", systemClock));
    if (name === "status") {
      const lines = await storyStatus(story);
      context.stdout(context.json ? JSON.stringify({ target, status: lines }) + "\n" : lines.join("\n") + "\n");
      return EXIT.ok;
    }
    if (story.kind === "tests" && CODE_ONLY.has(name)) {
      return report(context, name, target, { ok: false, problems: [problem("STORY_KIND_TESTS", `${target} is a test-only story: it has no ${name} step`, 1)] });
    }
    const step = STEPS[name];
    return step === undefined ? EXIT.usage : report(context, name, target, await step(story, systemClock));
  },
};
