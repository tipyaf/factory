import { join } from "node:path";
import { TARGET } from "../../gate/checklist.ts";
import { isStage, STAGES } from "../../gate/required-items.ts";
import { gateStatus, runGate } from "../../gate/run.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import { appendRecord, GATES_FILE, parseJsonLines, type GateRecord } from "../../state/records.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = ["usage: fx gate <stage> <REQ-nnn/S-n>", "       fx gate status <REQ-nnn/S-n>", ""].join("\n");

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

async function gate(context: CommandContext, stage: string, target: string): Promise<number> {
  if (!isStage(stage)) {
    context.stderr(`unknown stage: ${stage}; use ${STAGES.join(" or ")}\n${USAGE}`);
    return EXIT.usage;
  }
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const project = (await nodeFs.readText(join(workspace.root, ".factory", "project.yaml"))) ?? "";
  const outcome = await runGate({
    root: workspace.root,
    stage,
    target,
    fs: nodeFs,
    records: workspace.records,
    level: readProjectLevel(project) ?? "unknown",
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

/** `fx gate <stage> <target>` and `fx gate status <target>` (REQ-003/S-4). */
export const gateCommand: Command = {
  name: "gate",
  summary: "Run a stage gate: gate <stage> <REQ-nnn/S-n> | gate status <REQ-nnn/S-n>",
  async run(context) {
    const [first, target, ...rest] = context.args;
    if (first === undefined || target === undefined || rest.length > 0 || !TARGET.test(target)) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    return first === "status" ? status(context, target) : gate(context, first, target);
  },
};
