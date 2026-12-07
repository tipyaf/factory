import { TARGET } from "../../gate/checklist.ts";
import { greenStep } from "../../loop/green.ts";
import { landStep } from "../../loop/land.ts";
import { redStep } from "../../loop/red.ts";
import { startStory, type StepOutcome } from "../../loop/start.ts";
import { openStory, type StoryContext } from "../../loop/story-context.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = ["usage: fx story start|red|green|land <REQ-nnn/S-n>", ""].join("\n");

type Step = (story: StoryContext, at: string) => Promise<StepOutcome>;

const STEPS: Readonly<Record<string, Step>> = {
  start: startStory,
  red: redStep,
  green: greenStep,
  land: landStep,
};

function report(context: CommandContext, name: string, target: string, outcome: StepOutcome): number {
  if (context.json) {
    context.stdout(JSON.stringify({ step: name, target, ...outcome }) + "\n");
  } else if (outcome.ok) {
    context.stdout(`${name} ${target}: done (${outcome.detail})\n`);
  } else {
    context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join("") + `${name} ${target}: failed\n`);
  }
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

/** `fx story <step> <target>` (REQ-004). */
export const storyCommand: Command = {
  name: "story",
  summary: "Run the story loop: story start|red|green|land <REQ-nnn/S-n>",
  async run(context) {
    const [name = "", target, ...rest] = context.args;
    const step = STEPS[name];
    if (step === undefined || target === undefined || !TARGET.test(target) || rest.length > 0) {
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
    return report(context, name, target, await step(story, new Date().toISOString()));
  },
};
