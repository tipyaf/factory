import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import type { Problem } from "../spec/read.ts";
import { readNodeRange, requiredTools, toolchainProblems, type Comparator } from "../story/toolchain.ts";
import { hasSandboxExec } from "./sandbox-paths.ts";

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

/** The problems of the runtime for the command `args`: Node, the tools on the PATH and the sandbox. */
export function checkToolchain(args: readonly string[]): Problem[] {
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
      ? { sandbox: { platform: process.platform, sandboxExec: hasSandboxExec() } }
      : {}),
  });
  if (parsed.ok) return problems;
  return [parsed.problem, ...problems];
}
