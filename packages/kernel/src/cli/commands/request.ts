import { stat } from "node:fs/promises";
import { join } from "node:path";
import { acceptRequest } from "../../loop/accept.ts";
import { acceptanceFix } from "../../loop/acceptance-fix.ts";
import { requestStories } from "../../loop/amend.ts";
import { checkRequest } from "../../loop/request-check.ts";
import { openRequestPr } from "../../loop/request-pr.ts";
import { syncRequest } from "../../loop/request-sync.ts";
import { runStory, type StoryRun } from "../../loop/run.ts";
import { openStory } from "../../loop/story-context.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { blockedStories, storyOrder } from "../../story/order.ts";
import { roundLine } from "../../story/acceptance-fix.ts";
import { attributionTitles, requestCheckLines } from "../../story/request.ts";
import { limitStop } from "../../story/run-limits.ts";
import { identityAllowed } from "../actor.ts";
import { nodeFs } from "../node-fs.ts";
import { requestNewRun } from "../request-new.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";
import { printRun, stateFields, stateLines } from "./story.ts";

const USAGE = "usage: fx request run|check|fix|accept|sync|pr <REQ-nnn>\n       fx request new <type> ... (fx request new prints its options)\n";

interface StoryReport {
  readonly target: string;
  readonly landed: boolean;
  readonly entries: StoryRun["entries"];
}

/** The stories stopped at a limit and those left out because they depend on one. */
interface Stops {
  readonly stopped: readonly { readonly target: string; readonly code: string }[];
  readonly skipped: readonly { readonly target: string; readonly after: string }[];
}

const NO_STOPS: Stops = { stopped: [], skipped: [] };

function json(context: CommandContext, request: string, order: readonly string[], stories: readonly StoryReport[], problems: readonly unknown[], { stopped, skipped }: Stops = NO_STOPS): void {
  context.stdout(JSON.stringify({ request, order, stories, problems, ...(stopped.length === 0 ? {} : { stopped }), ...(skipped.length === 0 ? {} : { skipped }) }) + "\n");
}

function stopLines({ stopped, skipped }: Stops): string {
  return [...stopped.map((item) => `stopped at a limit: ${item.target} ${item.code}`), ...skipped.map((item) => `not started: ${item.target}, it depends on ${item.after}`)].map((line) => `${line}\n`).join("");
}

async function runRequest(context: CommandContext, root: string, request: string): Promise<number> {
  const stories = await requestStories(root, request);
  const { order, problems } = storyOrder(stories);
  if (problems.length > 0) {
    if (context.json) json(context, request, order, [], problems);
    else context.stdout(problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  const reports: StoryReport[] = [];
  const at = (): string => new Date().toISOString();
  const stopped = new Map<string, string>();
  const stops = (): Stops => ({
    stopped: [...stopped].map(([id, code]) => ({ target: `${request}/${id}`, code })),
    skipped: blockedStories(stories, [...stopped.keys()]).map(({ id, after }) => ({ target: `${request}/${id}`, after: `${request}/${after}` })),
  });
  for (const id of order) {
    if (blockedStories(stories, [...stopped.keys()]).some((item) => item.id === id)) continue;
    const target = `${request}/${id}`;
    const story = await openStory(root, target);
    if (Array.isArray(story)) {
      if (context.json) json(context, request, order, reports, story, stops());
      else context.stdout(story.map((item) => `${item.code} ${item.message}\n`).join("") + stopLines(stops()));
      return EXIT.problems;
    }
    const result = await runStory(story, at);
    reports.push({ target, landed: result.ok, entries: result.entries });
    if (!context.json) printRun(context, target, result);
    if (result.ok) continue;
    const last = result.entries.at(-1);
    const failed = last !== undefined && "outcome" in last && !last.outcome.ok ? last.outcome.problems : [];
    const code = failed[0]?.code;
    if (code !== undefined && limitStop(failed)) {
      stopped.set(id, code);
      continue;
    }
    if (context.json) json(context, request, order, reports, [], stops());
    else context.stdout(stopLines(stops()));
    return EXIT.problems;
  }
  if (context.json) json(context, request, order, reports, [], stops());
  else context.stdout(stopped.size === 0 ? `request ${request}: ${String(order.length)} stories landed\n` : stopLines(stops()));
  return stopped.size === 0 ? EXIT.ok : EXIT.problems;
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
  const { state } = outcome.run;
  if (context.json) context.stdout(JSON.stringify({ request, head, result: passed ? "pass" : "fail", checks, ...attributionTitles(attribution), acceptance, ...stateFields(state) }) + "\n");
  else context.stdout([...requestCheckLines(request, checks, attribution), `acceptance gate: ${acceptance}`, ...stateLines(request, state, true)].join("\n") + "\n");
  // A branch checked out somewhere only leaves the records to commit there: it says nothing about the check.
  const refused = "problems" in state && state.problems.some((item) => item.code !== "STATE_COMMIT_CHECKED_OUT");
  return passed && acceptance === "pass" && !refused ? EXIT.ok : EXIT.problems;
}

async function fixCommandRun(context: CommandContext, root: string, request: string): Promise<number> {
  const outcome = await acceptanceFix(root, request, () => new Date().toISOString());
  const failed = outcome.problems.length > 0 || outcome.rounds.some((round) => round.result === "fail");
  if (context.json) {
    const rounds = outcome.rounds.map((round) => ({ target: round.target, result: round.result, problems: round.problems }));
    context.stdout(JSON.stringify({ request, rounds, problems: outcome.problems }) + "\n");
  } else {
    context.stdout([...outcome.rounds.map((round) => roundLine(round.target, round.result, round.problems)), ...outcome.problems.map((item) => `${item.code} ${item.message}`)].map((line) => `${line}\n`).join(""));
  }
  return failed ? EXIT.problems : EXIT.ok;
}

async function acceptCommandRun(context: CommandContext, root: string, request: string): Promise<number> {
  const outcome = await acceptRequest(root, request, () => new Date().toISOString());
  if (!outcome.ok) {
    if (context.json) context.stdout(JSON.stringify({ request, problems: outcome.problems }) + "\n");
    else context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  const { accepted, checks, rounds, failed, problems } = outcome;
  if (context.json) {
    const report = rounds.map((round) => ({ target: round.target, result: round.result }));
    const stillFailing = { code: "REQUEST_STILL_FAILING", message: `still failing after the fix round: ${failed.join(", ")}`, line: 0 };
    const reported = accepted || problems.length > 0 ? problems : [stillFailing];
    context.stdout(JSON.stringify({ request, result: accepted ? "accepted" : "not accepted", checks, rounds: report, problems: reported }) + "\n");
    return accepted ? EXIT.ok : EXIT.problems;
  }
  const lines = rounds.map((round) => roundLine(round.target, round.result, round.problems));
  if (accepted) {
    lines.push(rounds.length === 0 ? `request accept ${request}: accepted` : `request accept ${request}: accepted after ${String(rounds.length)} fix round${rounds.length === 1 ? "" : "s"}`);
  } else {
    lines.push(...problems.map((item) => `${item.code} ${item.message}`));
    if (problems.length > 0) lines.push(`no story to fix: ${[...new Set(problems.map((item) => item.code))].join(", ")}`);
    else lines.push(`still failing after the fix round: ${failed.join(", ")}`);
    lines.push(`request accept ${request}: not accepted`);
  }
  context.stdout(lines.map((line) => `${line}\n`).join(""));
  return accepted ? EXIT.ok : EXIT.problems;
}

async function syncCommandRun(context: CommandContext, root: string, request: string): Promise<number> {
  const outcome = await syncRequest(root, request);
  const { head, main, changed, problems } = outcome;
  const said = changed ? "took" : "already has";
  if (context.json) context.stdout(JSON.stringify({ head, main, changed, problems }) + "\n");
  else if (problems.length > 0) context.stdout(problems.map((item) => `${item.code} ${item.message}\n`).join(""));
  else context.stdout(`fx/${request}/integration ${said} main at ${main.slice(0, 7)}\n`);
  return problems.length > 0 ? EXIT.problems : EXIT.ok;
}

async function prCommandRun(context: CommandContext, root: string, request: string): Promise<number> {
  const outcome = await openRequestPr(root, request, () => new Date().toISOString());
  if (!outcome.ok) {
    if (context.json) context.stdout(JSON.stringify({ request, problems: outcome.problems }) + "\n");
    else context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  const { state } = outcome;
  if (context.json) context.stdout(JSON.stringify({ request, url: outcome.url, head: outcome.head, ...(state === undefined ? {} : stateFields(state)) }) + "\n");
  else context.stdout([outcome.already ? `already opened: ${outcome.url}` : outcome.url, ...(state === undefined ? [] : stateLines(request, state, true))].map((line) => `${line}\n`).join(""));
  return EXIT.ok;
}

/** `fx request`: runs the stories of a request in dependency order (REQ-022), or creates one (REQ-066). */
export const requestCommand: Command = {
  name: "request",
  summary: "Run the stories of a request in dependency order, or its checks, or create one: request run|check|fix|accept|sync|pr <REQ-nnn>, request new <type>",
  async run(given) {
    const context = { ...given, json: given.json || given.args.includes("--json"), args: given.args.filter((arg) => arg !== "--json") };
    // `new` gets every `--json`, to refuse a repeated one.
    if (context.args[0] === "new") return requestNewRun(context, given.args.toSpliced(given.args.indexOf("new"), 1));
    const [name, request, ...rest] = context.args;
    if ((name !== "run" && name !== "check" && name !== "fix" && name !== "accept" && name !== "sync" && name !== "pr") || request === undefined || !/^REQ-\d{3,}$/.test(request) || rest.length > 0) {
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
    if (!(await identityAllowed(context, root))) return EXIT.problems;
    if (name === "sync") return syncCommandRun(context, root, request);
    if (name === "pr") return prCommandRun(context, root, request);
    if (name === "accept") return acceptCommandRun(context, root, request);
    if (name === "fix") return fixCommandRun(context, root, request);
    return name === "check" ? checkCommandRun(context, root, request) : runRequest(context, root, request);
  },
};
