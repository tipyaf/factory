import { join } from "node:path";
import { buildContextReport, type ContextBy, type ContextGroup } from "../../measure/context-report.ts";
import { loadPriceTables } from "../../measure/pricing.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import { readRunRecords } from "../../state/runs.ts";
import { appendStep, readSteps } from "../../state/steps.ts";
import { effectiveContextConfig, type ContextConfig } from "../../story/context-config.ts";
import { tuneContext, type TuneResult } from "../../story/context-tune.ts";
import type { StepRecord } from "../../story/steps.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const TUNE_USAGE = "usage: fx context tune [--apply] [--json]\n";
const USAGE = "usage: fx context report [--by agent|step|request|target] [--target <id>] [--json]\n";

interface Args {
  readonly by: ContextBy;
  readonly target?: string;
  readonly json: boolean;
}

function parseArgs(args: readonly string[], json: boolean): Args | undefined {
  let by: ContextBy = "agent";
  let target: string | undefined;
  let asJson = json;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "--json") {
      asJson = true;
      continue;
    }
    const value = args[++index];
    if (value === undefined || value.startsWith("--")) return undefined;
    if (flag === "--target") target = value;
    else if (flag === "--by" && (value === "agent" || value === "step" || value === "request" || value === "target")) by = value;
    else return undefined;
  }
  return target === undefined ? { by, json: asJson } : { by, target, json: asJson };
}

function shown(value: number | null, suffix = ""): string {
  return value === null ? "-" : `${String(value)}${suffix}`;
}

function formatGroup(item: ContextGroup): string[] {
  const { peak, peak_pct: pct, crossed, compactions, estimate } = item;
  const share = item.cacheReadShare === null ? "-" : item.cacheReadShare.toFixed(2);
  return [
    `${item.key}: ${String(item.runs)} runs, ${String(item.withContext)} with context, cost ${String(item.cost)} USD, cache read share ${share}`,
    `  peak: p50 ${shown(peak.p50)} (${shown(pct.p50, "%")}), p90 ${shown(peak.p90)} (${shown(pct.p90, "%")}), p99 ${shown(peak.p99)} (${shown(pct.p99, "%")}), max ${shown(peak.max)} (${shown(pct.max, "%")})`,
    `  crossed: watch ${String(crossed.watch)}, handoff ${String(crossed.handoff)}, hard ${String(crossed.hard)}`,
    `  compactions: ${String(compactions.drops)} drops, ${String(compactions.events)} events; stopped ${String(item.stopped)}; restarts ${String(item.restarts)}`,
    estimate === null
      ? "  restart estimate: none"
      : `  restart estimate (${String(estimate.runs)} runs): saving ${String(estimate.saving)} USD, overhead ${String(estimate.overhead)} USD, net ${String(estimate.net)} USD`,
  ];
}

function formatReport(config: ContextConfig, groups: readonly ContextGroup[]): string {
  const limit = (pct: number): string => `${String(pct)}% (${String((pct * config.working_window) / 100)} tokens)`;
  return [
    `mode ${config.mode}, working window ${String(config.working_window)} tokens`,
    `thresholds: watch ${limit(config.watch)}, handoff ${limit(config.handoff)}, hard ${limit(config.hard)}`,
    "",
    ...groups.flatMap((item) => formatGroup(item)),
    "",
    "Saving, overhead and net are estimates from the recorded series; they assume a restarted run grows like the stopped one.",
    "Limits: the cost of a stopped run is a lower bound; nothing measures the quality of a long run.",
  ].join("\n") + "\n";
}

function formatTune(result: TuneResult): string {
  const { before, after } = result;
  const keys = Object.keys(before) as (keyof ContextConfig)[];
  const lines = ["before: " + keys.map((key) => `${key} ${String(before[key])}`).join(", "), "after: " + keys.map((key) => `${key} ${String(after[key])}`).join(", ")];
  lines.push(...(result.reasons.length === 0 ? ["no change"] : result.reasons.map((reason) => `reason: ${reason}`)));
  lines.push(...result.alerts.map((item) => `alert ${item.alert}: ${item.detail}`));
  return lines.join("\n") + "\n";
}

/** Whether `root` is a linked worktree (its `.git` is a file), not the main checkout. */
async function isLinkedWorktree(root: string): Promise<boolean> {
  const git = join(root, ".git");
  return !(await nodeFs.isDirectory(git)) && (await nodeFs.readText(git)) !== undefined;
}

/** Appends the tuning and the alerts not already recorded since the last tuning (ADR-0069). */
async function applyTune(root: string, result: TuneResult, steps: readonly StepRecord[], lastTunedAt: string | null, level: string): Promise<void> {
  const at = new Date().toISOString();
  if (JSON.stringify(result.after) !== JSON.stringify(result.before)) {
    await appendStep(root, { at, level, step: "context_tuned", target: "factory", before: { ...result.before }, after: { ...result.after }, reasons: result.reasons });
  }
  const known = steps.filter((item) => item.step === "context_alert" && (lastTunedAt === null || item.at >= lastTunedAt));
  for (const item of result.alerts) {
    if (known.some((old) => old.alert === item.alert && old.detail === item.detail)) continue;
    await appendStep(root, { at, level, step: "context_alert", target: "factory", alert: item.alert, detail: item.detail });
  }
}

/** `fx context tune [--apply] [--json]` (REQ-035/S-7). */
async function runTune(context: Parameters<Command["run"]>[0], args: readonly string[]): Promise<number> {
  const apply = args.includes("--apply");
  const json = context.json || args.includes("--json");
  if (args.some((flag) => flag !== "--apply" && flag !== "--json")) {
    context.stderr(TUNE_USAGE);
    return EXIT.usage;
  }
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return EXIT.usage;
  }
  if (apply && (await isLinkedWorktree(root))) {
    context.stderr(`fx context tune --apply must run in the main checkout, not in a story worktree\n${TUNE_USAGE}`);
    return EXIT.usage;
  }
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const steps = await readSteps(root);
  const { config, problems } = effectiveContextConfig(projectText, steps);
  const clamped = problems.filter((item) => item.code === "CONTEXT_CONFIG_CLAMPED").map((item) => item.message);
  const { tables } = await loadPriceTables(root, nodeFs);
  const runs = await readRunRecords(root);
  const lastTunedAt = steps.filter((item) => item.step === "context_tuned").at(-1)?.at ?? null;
  const result = tuneContext({ config, clamped, runs, steps, lastTunedAt, tables });
  if (apply) await applyTune(root, result, steps, lastTunedAt, readProjectLevel(projectText) ?? "L0");
  context.stdout(json ? JSON.stringify(result) + "\n" : formatTune(result));
  return EXIT.ok;
}

/** `fx context report` (REQ-035/S-6). */
export const contextCommand: Command = {
  name: "context",
  summary: "Report on and tune the context of agent runs: context report [--by agent|step|request|target] [--target <id>] [--json] | context tune [--apply] [--json]",
  async run(context) {
    const [sub, ...rest] = context.args;
    if (sub === "tune") return runTune(context, rest);
    const args = sub === "report" ? parseArgs(rest, context.json) : undefined;
    if (args === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const steps = await readSteps(root);
    const { config, problems } = effectiveContextConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "", steps);
    for (const item of problems) context.stderr(`warning: ${item.code}: ${item.message}\n`);
    const { tables } = await loadPriceTables(root, nodeFs);
    const runs = await readRunRecords(root);
    const report = buildContextReport(args.target === undefined ? { runs, steps, config, tables } : { runs, steps, config, tables, target: args.target }, args.by);
    if (args.json) {
      context.stdout(JSON.stringify({ ...report, config, problems }) + "\n");
    } else {
      context.stdout(report.groups.length === 0 ? "no runs recorded\n" : formatReport(config, report.groups));
    }
    return EXIT.ok;
  },
};
