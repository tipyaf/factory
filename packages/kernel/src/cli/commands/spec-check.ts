import { resolve } from "node:path";
import { TARGET } from "../../gate/checklist.ts";
import { REQUEST_TARGET } from "../../gate/required-items.ts";
import { amendSpec } from "../../loop/amend.ts";
import { runArchitect, runArchitectGated } from "../../loop/architect.ts";
import { runPlanner, runPlannerAsking, runPlannerGated } from "../../loop/planner.ts";
import { specWrite, specWriteGated } from "../../loop/spec-write.ts";
import { amendLines, isRequestId, regatedList } from "../../story/amend.ts";
import { breakdownWriteRefusal } from "../../story/bug-design.ts";
import { checkProjectSpecs } from "../../spec/check.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import type { Problem } from "../../spec/read.ts";
import { askScreenQuestion, readScreen } from "../../state/screen-question.ts";
import { commandActor, identityAllowed } from "../actor.ts";
import { nodeFs } from "../node-fs.ts";
import { printWarnings, reuseLines } from "./gate.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = 'usage: fx spec check [request-folder]\n       fx spec breakdown <REQ-nnn> [--no-gate] [--ask]\n       fx spec architect <REQ-nnn> [--no-gate]\n       fx spec write <REQ-nnn> [--no-gate] [--ask]\n       fx spec amend <REQ-nnn[/S-n]> --reason "<text>" [--on <REQ-mmm>]\n';

/** The arguments without `--ask`, which `write` and `breakdown` read from their context (REQ-076/S-4, S-5). */
function withoutAsk(args: readonly string[]): string[] {
  return args.filter((arg) => arg !== "--ask");
}

async function amend(base: CommandContext, all: readonly string[]): Promise<number> {
  const trailing = all.at(-1) === "--json";
  const args = trailing ? all.slice(0, -1) : all;
  const context: CommandContext = trailing ? { ...base, json: true } : base;
  const [target, flag, reason, ...rest] = args;
  const [onFlag, on, ...extra] = rest;
  const onValid = onFlag === undefined || (onFlag === "--on" && on !== undefined && isRequestId(on) && extra.length === 0);
  if (target === undefined || !(TARGET.test(target) || REQUEST_TARGET.test(target)) || flag !== "--reason" || reason === undefined || !onValid) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  if (!(await identityAllowed(context, root))) return EXIT.problems;
  const outcome = await amendSpec({ root, target, reason, ...(on === undefined ? {} : { on }) });
  printWarnings(context, outcome.gates);
  const problems = [
    ...outcome.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message })),
    ...outcome.gates.flatMap((record) => record.problems),
  ];
  if (context.json) {
    context.stdout(JSON.stringify({ amended: outcome.ok, target, files: outcome.files, regated: outcome.regated, design: outcome.design, breakdown: outcome.breakdown, architecture: outcome.architecture, superseded: outcome.superseded, gates: outcome.gates, problems }) + "\n");
  } else {
    const lines = outcome.problems.map((item) => `${item.path ?? ""}:${String(item.line)} ${item.code} ${item.message}`);
    const gateLines = outcome.gates.flatMap((record) => record.problems).map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}`);
    const reuses = outcome.gates.flatMap((record) => reuseLines(record, `fx gate ${record.stage} ${record.target} --fresh`).map((line) => `${record.stage} ${record.target}: ${line}`));
    const regated = regatedList(outcome);
    const shown = amendLines(target, { ok: outcome.ok, gates: outcome.gates, files: outcome.files, regated, superseded: outcome.superseded, verifierSkipped: outcome.verifierSkipped });
    const next = outcome.ok && outcome.design ? [`next: fx design validate ${target}`] : [];
    context.stdout([...lines, ...gateLines, ...reuses, ...shown, ...next].map((line) => `${line}\n`).join(""));
  }
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

function lastWriteLine(request: string, outcome: { readonly ok: boolean; readonly amendedFiles: readonly string[]; readonly gates: readonly { readonly target: string }[] }): string {
  if (!outcome.ok) return `fix the files, then run fx spec amend ${request} --reason "<text>"\n`;
  if (outcome.amendedFiles.length === 0) return `gated ${request}: nothing to amend\n`;
  return `amended ${request}: ${String(outcome.amendedFiles.length)} files, re-gated ${outcome.gates.map((record) => record.target).join(", ")}\n`;
}

async function write(base: CommandContext, all: readonly string[]): Promise<number> {
  const trailing = all.at(-1) === "--json";
  const args = trailing ? all.slice(0, -1) : all;
  const context: CommandContext = trailing ? { ...base, json: true } : base;
  const [request, ...extra] = args;
  const noGate = extra.length === 1 && extra[0] === "--no-gate";
  if (request === undefined || !isRequestId(request) || (extra.length > 0 && !noGate)) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  if (!(await identityAllowed(context, root))) return EXIT.problems;
  if (!noGate && commandActor(context) === undefined) return EXIT.problems;
  const clock = (): string => new Date().toISOString();
  const outcome = noGate ? { ...(await specWrite(root, request, clock)), gates: [], gateProblems: [], gated: false, amendedFiles: [] } : await specWriteGated(root, request, clock, base.args.includes("--ask"));
  printWarnings(context, outcome.gates);
  const copyProblems = outcome.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message }));
  const problems = [...copyProblems, ...outcome.gateProblems];
  if (context.json) {
    const gates = outcome.gates.map((record) => ({ target: record.target, result: record.result, problems: record.problems }));
    context.stdout(JSON.stringify({ request, written: outcome.written, gates, problems }) + "\n");
  } else if (!outcome.gated && outcome.ok) {
    context.stdout(`spec write ${request}: ${String(outcome.stories)} stories written\nnext: fx spec amend ${request} --reason "<text>"\n`);
  } else if (!outcome.gated) {
    context.stdout(problems.map((item) => (item.path === "" ? `${item.code} ${item.message}\n` : `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`)).join(""));
  } else {
    const head = `spec write ${request}: ${String(outcome.stories)} stories written\n`;
    const lines = outcome.gateProblems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
    const gates = outcome.gates.map((record) => `gate specs ${record.target}: ${record.result}\n`);
    const last = lastWriteLine(request, outcome);
    context.stdout([head, ...gates, ...lines, last].join(""));
  }
  const asked = "asked" in outcome && outcome.asked;
  if (asked && !context.json) context.stdout(`a question waits for your answer: fx inbox\n`);
  return outcome.ok || asked ? EXIT.ok : EXIT.problems;
}

async function architect(base: CommandContext, all: readonly string[]): Promise<number> {
  const trailing = all.at(-1) === "--json";
  const args = trailing ? all.slice(0, -1) : all;
  const context: CommandContext = trailing ? { ...base, json: true } : base;
  const [request, ...extra] = args;
  const noGate = extra.length === 1 && extra[0] === "--no-gate";
  if (request === undefined || !isRequestId(request) || (extra.length > 0 && !noGate)) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  if (!(await identityAllowed(context, root))) return EXIT.problems;
  if (!noGate && commandActor(context) === undefined) return EXIT.problems;
  const outcome = noGate ? { ...(await runArchitect({ root, request })), gates: [], gateProblems: [], gated: false, amendedFiles: [] } : await runArchitectGated({ root, request });
  const copyProblems = outcome.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message }));
  const problems = [...copyProblems, ...outcome.gateProblems];
  if (context.json) {
    const gates = outcome.gates.map((record) => ({ target: record.target, result: record.result, problems: record.problems }));
    context.stdout(JSON.stringify({ request, written: outcome.written, gates, problems }) + "\n");
  } else if (!outcome.gated && outcome.ok) {
    context.stdout(`spec architect ${request}: plan written, ${String(outcome.proposals)} proposals\nnext: fx spec amend ${request} --reason "<text>"\n`);
  } else if (!outcome.gated) {
    context.stdout(problems.map((item) => (item.path === "" ? `${item.code} ${item.message}\n` : `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`)).join(""));
  } else {
    const head = `spec architect ${request}: plan written, ${String(outcome.proposals)} proposals\n`;
    const lines = outcome.gateProblems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
    const gates = outcome.gates.map((record) => `gate ${record.stage} ${record.target}: ${record.result}\n`);
    const last = outcome.ok
      ? `amended ${request}: ${String(outcome.amendedFiles.length)} files, re-gated ${outcome.gates.map((record) => record.target === request ? record.stage : record.target).join(", ")}\n`
      : `fix the files, then run fx spec amend ${request} --reason "<text>"\n`;
    context.stdout([head, ...lines, ...gates, last].join(""));
  }
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

/** The screen decision of a bug comes before the planner: a doubt is asked to the user here. */
async function screenRefused(root: string, request: string): Promise<Problem | undefined> {
  const refusal = breakdownWriteRefusal(request, await readScreen(root, request));
  if (refusal !== undefined) await askScreenQuestion(root, request);
  return refusal;
}

async function breakdown(base: CommandContext, all: readonly string[]): Promise<number> {
  const trailing = all.at(-1) === "--json";
  const args = trailing ? all.slice(0, -1) : all;
  const context: CommandContext = trailing ? { ...base, json: true } : base;
  const [request, ...extra] = args;
  const noGate = extra.length === 1 && extra[0] === "--no-gate";
  if (request === undefined || !REQUEST_TARGET.test(request) || (extra.length > 0 && !noGate)) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  if (!(await identityAllowed(context, root))) return EXIT.problems;
  if (!noGate && commandActor(context) === undefined) return EXIT.problems;
  const gatedPlanner = base.args.includes("--ask") ? runPlannerAsking : runPlannerGated;
  const refusal = await screenRefused(root, request);
  const ungated = { gates: [], gateProblems: [], gated: false, amendedFiles: [] };
  const outcome =
    refusal !== undefined
      ? { ok: false, written: [], stories: 0, problems: [refusal], ...ungated }
      : noGate
        ? { ...(await runPlanner({ root, request })), ...ungated }
        : await gatedPlanner({ root, request });
  const copyProblems = outcome.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message }));
  const problems = [...copyProblems, ...outcome.gateProblems];
  if (context.json) {
    const gates = outcome.gates.map((record) => ({ target: record.target, result: record.result, problems: record.problems }));
    context.stdout(JSON.stringify({ request, written: outcome.written, gates, problems }) + "\n");
  } else if (!outcome.gated && outcome.ok) {
    context.stdout(`spec breakdown ${request}: breakdown written, ${String(outcome.stories)} stories\nnext: fx spec amend ${request} --reason "<text>"\n`);
  } else if (!outcome.gated) {
    context.stdout(problems.map((item) => (item.path === "" ? `${item.code} ${item.message}\n` : `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`)).join(""));
  } else {
    const head = `spec breakdown ${request}: breakdown written, ${String(outcome.stories)} stories\n`;
    const lines = outcome.gateProblems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
    const gates = outcome.gates.map((record) => `gate ${record.stage} ${record.target}: ${record.result}\n`);
    const last = outcome.ok
      ? `amended ${request}: ${String(outcome.amendedFiles.length)} files, re-gated ${outcome.gates.map((record) => (record.target === request ? record.stage : record.target)).join(", ")}\n`
      : `fix the files, then run fx spec amend ${request} --reason "<text>"\n`;
    context.stdout([head, ...lines, ...gates, last].join(""));
  }
  if ("asked" in outcome && outcome.asked) {
    if (!context.json) context.stdout(`a question waits for your answer: fx inbox\n`);
    return EXIT.ok;
  }
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

/** `fx spec check [path]`: checks rules and one request folder, or every request (REQ-002/S-6). */
export const specCommand: Command = {
  name: "spec",
  summary: "Check or amend spec files: spec check [request-folder] | spec amend <target> --reason <text>",
  async run(context) {
    if (context.args[0] === "architect") return architect(context, context.args.slice(1));
    if (context.args[0] === "breakdown") return breakdown(context, withoutAsk(context.args.slice(1)));
    if (context.args[0] === "write") return write(context, withoutAsk(context.args.slice(1)));
    if (context.args[0] === "amend") return amend(context, context.args.slice(1));
    const [action, path, ...rest] = context.args;
    if (action !== "check" || rest.length > 0) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const cwd = process.cwd();
    const root = await findFactoryRoot(cwd, nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${cwd} or above\n`);
      return EXIT.usage;
    }
    const folder = path === undefined ? undefined : resolve(cwd, path);
    if (folder !== undefined && !(await nodeFs.isDirectory(folder))) {
      context.stderr(`path not found: ${String(path)}\n`);
      return EXIT.usage;
    }
    const report = await checkProjectSpecs(root, folder, nodeFs);
    const problems = report.problems.map(({ path: file, line, code, message }) => ({ path: file ?? "", line, code, message }));
    if (context.json) {
      context.stdout(JSON.stringify({ problems }) + "\n");
    } else {
      const lines = problems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
      context.stdout(lines.join("") + `${String(problems.length)} problems in ${String(report.files)} files\n`);
    }
    return problems.length === 0 ? EXIT.ok : EXIT.problems;
  },
};
