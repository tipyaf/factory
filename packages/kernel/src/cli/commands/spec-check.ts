import { resolve } from "node:path";
import { TARGET } from "../../gate/checklist.ts";
import { REQUEST_TARGET } from "../../gate/required-items.ts";
import { amendSpec } from "../../loop/amend.ts";
import { specWrite } from "../../loop/spec-write.ts";
import { isRequestId } from "../../story/amend.ts";
import { checkProjectSpecs } from "../../spec/check.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = 'usage: fx spec check [request-folder]\n       fx spec write <REQ-nnn>\n       fx spec amend <REQ-nnn[/S-n]> --reason "<text>" [--on <REQ-mmm>]\n';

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
  const outcome = await amendSpec({ root, target, reason, ...(on === undefined ? {} : { on }) });
  const problems = [
    ...outcome.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message })),
    ...outcome.gates.flatMap((record) => record.problems),
  ];
  if (context.json) {
    context.stdout(JSON.stringify({ amended: outcome.ok, target, files: outcome.files, regated: outcome.regated, superseded: outcome.superseded, gates: outcome.gates, problems }) + "\n");
  } else {
    const lines = outcome.problems.map((item) => `${item.path ?? ""}:${String(item.line)} ${item.code} ${item.message}\n`);
    const gates = outcome.gates.map((record) => `gate specs ${record.target}: ${record.result}\n`);
    const gateLines = outcome.gates.flatMap((record) => record.problems).map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
    const superseded = outcome.superseded.length === 0 ? "" : `, review superseded ${outcome.superseded.join(", ")}`;
    const skipped = outcome.verifierSkipped.length === 0 ? "" : `verifier skipped: ${outcome.verifierSkipped.join(", ")}\n`;
    const last = outcome.ok ? `amended ${target}: ${String(outcome.files.length)} files, re-gated ${outcome.regated.join(", ")}${superseded}\n${skipped}` : "";
    context.stdout([...lines, ...gateLines, ...gates, last].join(""));
  }
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

async function write(base: CommandContext, all: readonly string[]): Promise<number> {
  const trailing = all.includes("--json");
  const args = all.filter((arg) => arg !== "--json");
  const context: CommandContext = trailing ? { ...base, json: true } : base;
  const [request, ...extra] = args;
  if (request === undefined || !isRequestId(request) || extra.length > 0) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  const outcome = await specWrite(root, request, () => new Date().toISOString());
  const problems = outcome.problems.map(({ path, line, code, message }) => ({ path: path ?? "", line, code, message }));
  if (context.json) {
    context.stdout(JSON.stringify({ request, written: outcome.written, problems }) + "\n");
  } else if (outcome.ok) {
    context.stdout(`spec write ${request}: ${String(outcome.stories)} stories written\nnext: fx spec amend ${request} --reason "<text>"\n`);
  } else {
    context.stdout(problems.map((item) => (item.path === "" ? `${item.code} ${item.message}\n` : `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`)).join(""));
  }
  return outcome.ok ? EXIT.ok : EXIT.problems;
}

/** `fx spec check [path]`: checks rules and one request folder, or every request (REQ-002/S-6). */
export const specCommand: Command = {
  name: "spec",
  summary: "Check or amend spec files: spec check [request-folder] | spec amend <target> --reason <text>",
  async run(context) {
    if (context.args[0] === "write") return write(context, context.args.slice(1));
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
