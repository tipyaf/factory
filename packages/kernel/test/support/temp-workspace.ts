import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, rm, symlink, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const SKIPPED_NAMES = new Set(["node_modules", ".git", "reports", ".stryker-tmp", ".DS_Store"]);

export interface TempWorkspaceOptions {
  /** Repository-relative paths left out of the copy, for example `packages/kernel/test`. */
  readonly omit?: readonly string[];
}

/** Copies the repository into a fresh temporary directory and links its installed dependencies. */
export async function createTempWorkspace(options: TempWorkspaceOptions = {}): Promise<string> {
  const omit = (options.omit ?? []).map((path) => path.split("/").join(sep));
  const dir = await mkdtemp(join(tmpdir(), "fx-ws-"));
  await cp(repoRoot, dir, {
    recursive: true,
    filter: (source) => {
      const rel = relative(repoRoot, source);
      if (rel === "") return true;
      const parts = rel.split(sep);
      if (parts.some((part) => SKIPPED_NAMES.has(part))) return false;
      if (parts[0] === ".claude" && parts[1] === "worktrees") return false;
      return !omit.some((path) => rel === path || rel.startsWith(path + sep));
    },
  });
  await linkNodeModules(repoRoot, dir);
  const packagesDir = join(repoRoot, "packages");
  for (const name of await readdir(packagesDir)) {
    await linkNodeModules(join(packagesDir, name), join(dir, "packages", name));
  }
  return dir;
}

async function linkNodeModules(fromDir: string, toDir: string): Promise<void> {
  const source = join(fromDir, "node_modules");
  const exists = await stat(source).then(() => true, () => false);
  const targetParentExists = await stat(toDir).then(() => true, () => false);
  if (exists && targetParentExists) await symlink(source, join(toDir, "node_modules"), "dir");
}

/** Runs `fn` in a temporary workspace and always removes it afterwards, whether `fn` succeeds or throws. */
export async function withTempWorkspace<T>(
  fn: (dir: string) => Promise<T>,
  options: TempWorkspaceOptions = {},
): Promise<T> {
  const dir = await createTempWorkspace(options);
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export interface RunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * The environment of a command of a test. Vitest's own environment variables are not passed on, nor the agent run marker
 * `FX_AGENT_RUN`, so that a test behaves the same inside an agent run; `extraEnv` sets it when a test wants it.
 * `FX_ACTOR` is `user` whatever the caller declares; `extraEnv` sets another actor, or none with an empty value.
 */
export function childEnv(extraEnv: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("VITEST") && key !== "NODE_OPTIONS" && key !== "TEST" && key !== "FX_AGENT_RUN") env[key] = value;
  }
  return Object.assign(env, { FX_ACTOR: "user" }, extraEnv);
}

/** Runs a command with the environment of `childEnv` and collects its output. With `input`, the command reads that text on its standard input. */
export function run(command: string, args: readonly string[], cwd: string, extraEnv: Readonly<Record<string, string>> = {}, input?: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: childEnv(extraEnv) });
    if (input !== undefined) child.stdin.end(input);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}
