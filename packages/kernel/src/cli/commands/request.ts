import { stat } from "node:fs/promises";
import { join } from "node:path";
import { requestStories } from "../../loop/amend.ts";
import { checkRequest } from "../../loop/request-check.ts";
import { openRequestPr } from "../../loop/request-pr.ts";
import { runStory, type StoryRun } from "../../loop/run.ts";
import { openStory } from "../../loop/story-context.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { storyOrder } from "../../story/order.ts";
import { attributionTitles, requestCheckLines } from "../../story/request.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";
import { printRun } from "./story.ts";

const USAGE = "usage: fx request run|check|pr <REQ-nnn>\n";

interface StoryReport {
  readonly target: string;
  readonly landed: boolean;
  readonly entries: StoryRun["entries"];
}

function json(context: CommandContext, request: string, order: readonly string[], stories: readonly StoryReport[], problems: readonly unknown[]): void {
  context.stdout(JSON.stringify({ request, order, stories, problems }) + "\n");
}

async function runRequest(context: CommandContext, root: string, request: string): Promise<number> {
  const { order, problems } = storyOrder(await requestStories(root, request));
  if (problems.length > 0) {
    if (context.json) json(context, request, order, [], problems);
    else context.stdout(problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  const reports: StoryReport[] = [];
  const at = (): string => new Date().toISOString();
  for (const id of order) {
    const target = `${request}/${id}`;
    const story = await openStory(root, target);
    if (Array.isArray(story)) {
      if (context.json) json(context, request, order, reports, story);
      else context.stdout(story.map((item) => `${item.code} ${item.message}\n`).join(""));
      return EXIT.problems;
    }
    const result = await runStory(story, at);
    reports.push({ target, landed: result.ok, entries: result.entries });
    if (!context.json) printRun(context, target, result);
    if (!result.ok) {
      if (context.json) json(context, request, order, reports, []);
      return EXIT.problems;
    }
  }
  if (context.json) json(context, request, order, reports, []);
  else context.stdout(`request ${request}: ${String(order.length)} stories landed\n`);
  return EXIT.ok;
}

async function checkCommandRun(context: CommandContext, root: string, request: string): Promise<number> {
  const outcome = await checkRequest(root, request, () => new Date().toISOString());
  if (!outcome.ok) {
    if (context.json) context.stdout(JSON.stringify({ request, problems: outcome.problems }) + "\n");
    else context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  const { head, checks, attribution, acceptance } = outcome.run;
  const passed = checks.every((check) => check.ok);
  if (context.json) context.stdout(JSON.stringify({ request, head, result: passed ? "pass" : "fail", checks, ...attributionTitles(attribution), acceptance }) + "\n");
  else context.stdout([...requestCheckLines(request, checks, attribution), `acceptance gate: ${acceptance}`].join("\n") + "\n");
  return passed && acceptance === "pass" ? EXIT.ok : EXIT.problems;
}

async function prCommandRun(context: CommandContext, root: string, request: string): Promise<number> {
  const outcome = await openRequestPr(root, request, () => new Date().toISOString());
  if (!outcome.ok) {
    if (context.json) context.stdout(JSON.stringify({ request, problems: outcome.problems }) + "\n");
    else context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  if (context.json) context.stdout(JSON.stringify({ request, url: outcome.url, head: outcome.head }) + "\n");
  else context.stdout(outcome.already ? `already opened: ${outcome.url}\n` : `${outcome.url}\n`);
  return EXIT.ok;
}

/** `fx request run <REQ-nnn>`: runs the stories of a request in dependency order (REQ-022). */
export const requestCommand: Command = {
  name: "request",
  summary: "Run the stories of a request in dependency order, or its checks: request run|check|pr <REQ-nnn>",
  async run(given) {
    const context = { ...given, json: given.json || given.args.includes("--json"), args: given.args.filter((arg) => arg !== "--json") };
    const [name, request, ...rest] = context.args;
    if ((name !== "run" && name !== "check" && name !== "pr") || request === undefined || !/^REQ-\d{3,}$/.test(request) || rest.length > 0) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    if (!(await stat(join(root, ".factory", "requests", request)).then((info) => info.isDirectory(), () => false))) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    if (name === "pr") return prCommandRun(context, root, request);
    return name === "check" ? checkCommandRun(context, root, request) : runRequest(context, root, request);
  },
};
