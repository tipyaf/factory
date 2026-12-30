import { TARGET } from "../../gate/checklist.ts";
import { arbitrateStep } from "../../loop/arbitrate.ts";
import { fixStep } from "../../loop/fix.ts";
import { greenStep } from "../../loop/green.ts";
import { landStep } from "../../loop/land.ts";
import { reviewStep } from "../../loop/review.ts";
import { redStep } from "../../loop/red.ts";
import { restartStory } from "../../loop/restart.ts";
import { readAnswers, readOverrides, retryStory, runStory, storyStatus, type StoryRun } from "../../loop/run.ts";
import { startStory, type Clock, type StepOutcome } from "../../loop/start.ts";
import { parseReasonAndCause } from "../../gate/override.ts";
import { commitStateRecords, type StateCommitOutcome } from "../../loop/state-commit.ts";
import { openStory, type StoryContext } from "../../loop/story-context.ts";
import { problem } from "../../spec/common.ts";
import { git } from "../../git/git.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import { appendRecord, CORRECTIONS_FILE } from "../../state/records.ts";
import { readSteps } from "../../state/steps.ts";
import { openDefect } from "../../story/run.ts";
import { isCommitName, parseCorrectOptions, planCorrection } from "../../story/correct.ts";
import { withSkipped } from "../../story/green.ts";
import { join } from "node:path";
import { commandActor, identityAllowed } from "../actor.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = ["usage: fx story start|red|green|land|arbitrate|review|fix|run|status <REQ-nnn/S-n>", '       fx story retry <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel [--new-review] [--keep-red]', '       fx story restart <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel', '       fx story correct <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel [--commit <sha>] [--closes <entry id>]', ""].join("\n");

type Step = (story: StoryContext, clock: Clock) => Promise<StepOutcome>;

const COMMITTING = new Set(["red", "green", "review", "fix", "land", "run", "retry", "correct", "arbitrate"]);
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

/** Prints the lines of a story run, as `fx story run` does. */
export function printRun(context: CommandContext, target: string, result: StoryRun): void {
  if (result.landed) {
    context.stdout(context.json ? JSON.stringify({ step: "run", target, ok: true, detail: "already landed" }) + "\n" : `run ${target}: already landed\n`);
  }
  for (const entry of result.entries) {
    if ("outcome" in entry) print(context, entry.name, target, entry.outcome);
    else if ("commit" in entry) context.stdout(context.json ? JSON.stringify({ step: entry.name, target, record: entry.record, commit: entry.commit, skipped: entry.skipped }) + "\n" : `${withSkipped(`adopted ${entry.record} from ${entry.commit.slice(0, 7)}`, entry.skipped)}\n`);
    else if (context.json) context.stdout(JSON.stringify({ step: entry.name, target, skipped: entry.skipped }) + "\n");
    else context.stdout(`${entry.name} ${target}: skipped (${entry.skipped})\n`);
  }
}

async function run(context: CommandContext, story: StoryContext): Promise<number> {
  const result = await runStory(story, systemClock);
  printRun(context, story.target, result);
  return result.ok ? EXIT.ok : EXIT.problems;
}

function valid(name: string, target: string | undefined, rest: readonly string[]): target is string {
  if (target === undefined || !TARGET.test(target)) return false;
  if (name === "correct") return parseCorrectOptions(rest) !== undefined;
  if (name === "retry" || name === "restart") return parseReasonAndCause(rest) !== undefined;
  return rest.length === 0 && (name in STEPS || name === "run" || name === "status");
}

/** The text lines a state commit adds to a command's output (REQ-034/S-1). */
export function stateLines(request: string, outcome: StateCommitOutcome, pushed: boolean): string[] {
  if ("problems" in outcome) return outcome.problems.map((item) => `${item.code} ${item.message}`);
  if (outcome.state === "unchanged") return ["state unchanged"];
  if (outcome.state === "no-branch") return [`state not committed: fx/${request}/integration is missing or merged`];
  return [`state committed: ${outcome.commit.slice(0, 7)}${pushed ? "" : " (not pushed)"}`];
}

/** The `--json` fields a state commit adds to a command's output. */
export function stateFields(outcome: StateCommitOutcome): Record<string, unknown> {
  return "problems" in outcome ? { problems: outcome.problems } : { state: outcome.state };
}

async function commitFound(root: string, name: string): Promise<boolean> {
  if (!isCommitName(name)) return false;
  const found = await git(["rev-parse", "--verify", "--quiet", `${name}^{commit}`], root);
  // A branch or a tag can be spelled like a hash: the commit found must start with the name.
  return found.code === 0 && found.stdout.startsWith(name.toLowerCase());
}

/** `fx story correct`: appends the correction record of a landed story (REQ-020/S-6). */
async function correct(context: CommandContext, json: boolean, root: string, target: string, rest: readonly string[]): Promise<number> {
  const options = parseCorrectOptions(rest);
  const level = readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  if (options === undefined || level === undefined) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const actor = commandActor({ json, stdout: context.stdout });
  if (actor === undefined) return EXIT.problems;
  const name = (await git(["config", "user.name"], root)).stdout.trim();
  const steps = await readSteps(root);
  const defectOpen = openDefect(steps, await readOverrides(root), target, await readAnswers(root)) !== undefined;
  const found = options.commit !== undefined && (await commitFound(root, options.commit));
  const plan = planCorrection({ ...options, commitFound: found, actor, steps, defectOpen, target, by: name === "" ? "unknown" : name, level, at: systemClock() });
  if (!plan.ok) {
    const failed = { step: "correct", target, ok: false, problems: plan.problems };
    context.stdout(json ? JSON.stringify(failed) + "\n" : plan.problems.map((item) => `${item.code} ${item.message}\n`).join("") + `correct ${target}: failed\n`);
    return EXIT.problems;
  }
  await appendRecord(join(root, CORRECTIONS_FILE), plan.correction);
  const state = await commitStateRecords(root, target.split("/")[0] ?? "", `state(${target}): correction`);
  const refused = "problems" in state;
  context.stdout(json ? JSON.stringify({ step: "correct", target, ok: !refused, correction: plan.correction, ...stateFields(state) }) + "\n" : [`corrected ${target}: ${plan.correction.cause}`, ...stateLines(target.split("/")[0] ?? "", state, true)].map((line) => `${line}\n`).join(""));
  return refused ? EXIT.problems : EXIT.ok;
}

/** `fx story <step> <target>`, `fx story run|status <target>` and `fx story retry` (REQ-004). */
export const storyCommand: Command = {
  name: "story",
  summary: "Run the story loop: story start|red|green|land|review|fix|run|status|retry|restart <REQ-nnn/S-n>",
  async run(context) {
    const [name = "", target, ...all] = context.args;
    const newReview = name === "retry" && all.includes("--new-review");
    const keepRed = name === "retry" && all.includes("--keep-red");
    const rest = name === "correct" ? all.filter((arg) => arg !== "--json") : name === "retry" ? all.filter((arg) => arg !== "--new-review" && arg !== "--keep-red") : all;
    if (!valid(name, target, rest)) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    if (COMMITTING.has(name) && !(await identityAllowed({ json: context.json || all.includes("--json"), stdout: context.stdout }, root))) return EXIT.problems;
    if (name === "correct") return correct(context, context.json || all.includes("--json"), root, target, rest);
    const decides = name === "retry" || name === "restart";
    const actor = decides ? commandActor(context) : undefined;
    if (decides && actor === undefined) return EXIT.problems;
    const story = await openStory(root, target);
    if (Array.isArray(story)) return report(context, name, target, { ok: false, problems: story });
    if (name === "run") return run(context, story);
    if (name === "retry") {
      return report(context, name, target, await retryStory(story, parseReasonAndCause(rest)?.reason ?? "", parseReasonAndCause(rest)?.cause ?? "", systemClock, actor, newReview, keepRed));
    }
    if (name === "restart") {
      const options = parseReasonAndCause(rest);
      const outcome = await restartStory(story, options?.reason ?? "", options?.cause ?? "", systemClock, actor);
      if (!outcome.ok) return report(context, name, target, outcome);
      const { tag, headTag, finished } = outcome;
      const head = headTag === undefined ? {} : { head_tag: headTag };
      const text = `restarted ${target}: ${[tag, headTag].filter((item) => item !== undefined).join(" ")}${finished ? " (finished)" : ""}`;
      context.stdout((context.json ? JSON.stringify({ step: "restart", target, ok: true, tag, ...head, records: finished ? 0 : 3 }) : text) + "\n");
      return EXIT.ok;
    }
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
