import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { TARGET } from "../../gate/checklist.ts";
import { planOverride } from "../../gate/override.ts";
import { isStage, STAGES } from "../../gate/required-items.ts";
import { gateStatus, runGate } from "../../gate/run.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import { appendRecord, GATES_FILE, OVERRIDES_FILE, parseJsonLines, type GateRecord } from "../../state/records.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = [
  "usage: fx gate <stage> <REQ-nnn/S-n>",
  "       fx gate status <REQ-nnn/S-n>",
  '       fx gate override <stage> <REQ-nnn/S-n> --reason "<text>"',
  "",
].join("\n");

interface Workspace {
  readonly root: string;
  readonly records: readonly GateRecord[];
}

async function openWorkspace(context: CommandContext): Promise<Workspace | undefined> {
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return undefined;
  }
  const text = (await nodeFs.readText(join(root, GATES_FILE))) ?? "";
  return { root, records: parseJsonLines<GateRecord>(text) };
}

async function status(context: CommandContext, target: string): Promise<number> {
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const stages = await gateStatus(workspace.records, target, workspace.root, nodeFs);
  if (context.json) {
    context.stdout(JSON.stringify({ target, stages }) + "\n");
  } else {
    const lines = STAGES.map((stage) => {
      const record = stages[stage];
      return record === null ? `${stage}: no valid gate` : `${stage}: pass ${record.at}${record.overridden ? " (overridden)" : ""}`;
    });
    context.stdout(lines.join("\n") + "\n");
  }
  return EXIT.ok;
}

async function projectLevel(root: string): Promise<string> {
  return readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "") ?? "unknown";
}

async function gitUser(cwd: string): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)("git", ["config", "user.name"], { cwd });
    return stdout.trim() === "" ? "unknown" : stdout.trim();
  } catch {
    return "unknown";
  }
}

async function override(context: CommandContext, args: readonly string[]): Promise<number> {
  const [stage, target, flag, reason, ...rest] = args;
  if (!isStage(stage) || target === undefined || !TARGET.test(target) || flag !== "--reason" || reason === undefined || rest.length > 0) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const plan = planOverride({
    records: workspace.records,
    stage,
    target,
    reason,
    by: await gitUser(workspace.root),
    level: await projectLevel(workspace.root),
    at: new Date().toISOString(),
  });
  if (!plan.ok) {
    if (context.json) context.stdout(JSON.stringify({ problems: plan.problems }) + "\n");
    else context.stdout(plan.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  await appendRecord(join(workspace.root, OVERRIDES_FILE), plan.override);
  await appendRecord(join(workspace.root, GATES_FILE), plan.gate);
  if (context.json) context.stdout(JSON.stringify({ override: plan.override, gate: plan.gate }) + "\n");
  else context.stdout(`gate ${stage} ${target}: overridden by ${plan.override.by}\n`);
  return EXIT.ok;
}

async function gate(context: CommandContext, stage: string, target: string): Promise<number> {
  if (!isStage(stage)) {
    context.stderr(`unknown stage: ${stage}; use ${STAGES.join(" or ")}\n${USAGE}`);
    return EXIT.usage;
  }
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const outcome = await runGate({
    root: workspace.root,
    stage,
    target,
    fs: nodeFs,
    records: workspace.records,
    level: await projectLevel(workspace.root),
    at: new Date().toISOString(),
  });
  if (outcome.kind === "missing-checklist") {
    context.stderr(`checklist not found: ${outcome.checklist}\n`);
    return EXIT.usage;
  }
  const record = outcome.record;
  await appendRecord(join(workspace.root, GATES_FILE), record);
  if (context.json) {
    context.stdout(JSON.stringify(record) + "\n");
  } else {
    const lines = record.problems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
    context.stdout(lines.join("") + `gate ${stage} ${target}: ${record.result}\n`);
  }
  return record.result === "pass" ? EXIT.ok : EXIT.problems;
}

/** `fx gate <stage> <target>`, `fx gate status <target>` (REQ-003/S-4) and `fx gate override` (REQ-003/S-5). */
export const gateCommand: Command = {
  name: "gate",
  summary: "Run, show or override a stage gate: gate <stage>|status|override ...",
  async run(context) {
    if (context.args[0] === "override") return override(context, context.args.slice(1));
    const [first, target, ...rest] = context.args;
    if (first === undefined || target === undefined || rest.length > 0 || !TARGET.test(target)) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    return first === "status" ? status(context, target) : gate(context, first, target);
  },
};
