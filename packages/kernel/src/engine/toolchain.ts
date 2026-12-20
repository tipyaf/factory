import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import type { Problem } from "../spec/read.ts";
import { readNodeRange, requiredTools, toolchainProblems, type Comparator, type RedEnvironmentInput } from "../story/toolchain.ts";
import type { StoryContext } from "../loop/story-context.ts";
import { namedTestRunners } from "../loop/story-tests.ts";
import { sandboxPath } from "./env.ts";
import { agentPathOf, agentSandboxInput, readablePaths } from "./sandbox-paths.ts";

const MANIFEST = new URL("../../package.json", import.meta.url);
const RANGE_FILE = "packages/kernel/package.json";

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function onPath(tool: string): boolean {
  return (process.env["PATH"] ?? "")
    .split(delimiter)
    .filter((folder) => folder !== "")
    .some((folder) => isExecutable(join(folder, tool)));
}

function factoryRoot(start: string): string | undefined {
  let folder = start;
  for (;;) {
    if (existsSync(join(folder, ".factory"))) return folder;
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
  }
}

function fixFolder(): string | undefined {
  const root = factoryRoot(process.cwd());
  return root !== undefined && existsSync(join(root, ".nvmrc")) ? root : undefined;
}

function engineRange(): string | undefined {
  try {
    const engines = (JSON.parse(readFileSync(MANIFEST, "utf8")) as { engines?: { node?: unknown } }).engines;
    return typeof engines?.node === "string" ? engines.node : undefined;
  } catch {
    return undefined;
  }
}

/** The paths `sandboxPath` keeps in place for an agent run of the factory checkout, none outside one. */
async function agentReadable(): Promise<string[]> {
  const root = factoryRoot(process.cwd());
  return root === undefined ? [] : await readablePaths(root, process.env["PATH"] ?? "").catch(() => []);
}

/** The problems of the runtime for the command `args`: Node, the tools on the PATH and the sandbox. */
export async function checkToolchain(args: readonly string[]): Promise<Problem[]> {
  const required = requiredTools(args);
  const rangeText = engineRange() ?? "";
  const parsed = readNodeRange(rangeText, "engines");
  const range: readonly Comparator[] = parsed.ok ? parsed.range : [];
  const fix = fixFolder();
  const problems = toolchainProblems({
    node: {
      version: process.versions.node,
      rangeText,
      range,
      rangeFile: RANGE_FILE,
      ...(fix === undefined ? {} : { fixFolder: fix }),
    },
    tools: ["git", "gh", "pnpm"].filter((tool) => required.includes(tool)).map((name) => ({ name, found: onPath(name) })),
    ...(required.includes("sandbox")
      ? { sandbox: await agentSandboxInput(agentPathOf(process.env, await agentReadable())) }
      : {}),
  });
  if (parsed.ok) return problems;
  return [parsed.problem, ...problems];
}

function firstExecutable(program: string, pathVariable: string): string | undefined {
  for (const folder of pathVariable.split(delimiter)) {
    if (folder !== "" && isExecutable(join(folder, program))) return join(folder, program);
  }
  return undefined;
}

function nodeVersion(pathVariable: string): Promise<string | null> {
  const node = firstExecutable("node", pathVariable);
  if (node === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(node, ["--version"], (error, stdout) => {
      resolve(error === null ? stdout.trim().replace(/^v/, "") : null);
    });
  });
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function projectRange(root: string): { text: string; source: "engines" | "nvmrc"; file: string } | undefined {
  try {
    const engines = (JSON.parse(readText(join(root, "package.json")) ?? "") as { engines?: { node?: unknown } }).engines;
    if (typeof engines?.node === "string") return { text: engines.node, source: "engines", file: "package.json" };
  } catch {
    // no readable manifest: the .nvmrc may ask
  }
  const nvmrc = readText(join(root, ".nvmrc"));
  return nvmrc === undefined ? undefined : { text: nvmrc, source: "nvmrc", file: ".nvmrc" };
}

async function dependenciesPresent(folder: string): Promise<boolean> {
  return (await readdir(folder).catch(() => [])).length > 0;
}

/** The environment the red step's agent commands and gate will use, gathered for `redEnvironmentProblems`. */
export async function redEnvironment(context: StoryContext): Promise<RedEnvironmentInput> {
  const { root } = context;
  const readable = await readablePaths(root, process.env["PATH"] ?? "");
  const pathVariable = sandboxPath(process.env["PATH"] ?? "", process.env["HOME"], readable);
  const wanted = await namedTestRunners(context);
  const names = [...new Set(wanted.map((runner) => runner.command.trim().split(/\s+/)[0] ?? "").filter((name) => name !== ""))];
  const found = projectRange(root);
  const parsed = found === undefined ? undefined : readNodeRange(found.text, found.source);
  const folder = existsSync(join(root, ".nvmrc")) ? root : undefined;
  const modules = join(context.names.worktree, "node_modules");
  return {
    node: {
      version: await nodeVersion(pathVariable),
      ...(found === undefined || parsed === undefined ? {} : parsed.ok ? { rangeText: found.text, range: parsed.range, rangeFile: found.file } : { rangeProblem: parsed.problem }),
      ...(folder === undefined ? {} : { fixFolder: folder }),
    },
    programs: names.map((name) => ({ name, found: firstExecutable(name, pathVariable) !== undefined })),
    dependencies: { folder: modules, present: await dependenciesPresent(modules) },
    sandbox: await agentSandboxInput(agentPathOf(process.env, readable)),
  };
}
