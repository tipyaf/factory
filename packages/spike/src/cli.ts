import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import { engineEnv } from "./compare/engine-env.ts";
import { readEngineUsage } from "./compare/engine-usage.ts";
import { buildReport } from "./compare/report.ts";
import type { ReportEntry } from "./compare/report.ts";
import { scenarioVerdict } from "./compare/scenarios.ts";
import { compareUsage } from "./compare/usage.ts";
import type { Usage } from "./compare/usage.ts";
import { engineModel } from "./providers/models.ts";
import { runProbe } from "./providers/probe.ts";

const ABSENT: Usage = { input: null, cacheWrite: null, cacheRead: null, output: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function today(): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function commandExists(command: string): boolean {
  if (command.includes("/")) return spawnSync(command, ["--version"], { stdio: "ignore", env: engineEnv(process.env) }).error === undefined;
  const lookup = process.platform === "win32" ? "where" : "which";
  return spawnSync(lookup, [command], { stdio: "ignore" }).status === 0;
}

function readEngineConfig(file: string): { model: string; command: string } {
  const config: unknown = parse(readFileSync(file, "utf8"));
  const engine = isRecord(config) ? config["engine"] : undefined;
  const model = isRecord(engine) ? engine["model"] : undefined;
  const command = isRecord(engine) ? engine["command"] : undefined;
  return {
    model: typeof model === "string" ? model : "claude-sonnet-5-5",
    command: typeof command === "string" ? command : "claude",
  };
}

async function probeEntry(file: string): Promise<ReportEntry> {
  const { model, command } = readEngineConfig(file);
  if (!commandExists(command)) return { status: "skipped", model };
  const result = await runProbe(engineModel(model, command, process.env));
  const engine = result.usage.engine === null ? null : readEngineUsage(result.usage.engine);
  const engineUsage = engine === null || "code" in engine ? ABSENT : engine;
  return {
    status: "ran",
    model,
    result,
    verdict: scenarioVerdict(result),
    usage: compareUsage(result.usage.library, engineUsage),
  };
}

/** The folder the user typed the command in: pnpm runs the script in the package folder and keeps it in INIT_CWD. */
function baseFolder(): string {
  const typedIn = process.env["INIT_CWD"];
  return process.env["npm_lifecycle_event"] === "probe" && typedIn !== undefined ? typedIn : process.cwd();
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      config: { type: "string", default: "packages/spike/probe.yaml" },
      out: { type: "string", default: "reports/probe" },
      json: { type: "boolean", default: false },
    },
  });
  const base = baseFolder();
  const entry = await probeEntry(resolve(base, values.config));
  const date = today();
  const { document, table } = buildReport(entry, date);
  const target = join(resolve(base, values.out), `${date}.json`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
  process.stdout.write(values.json ? `${JSON.stringify(document, null, 2)}\n` : `${table}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
});
