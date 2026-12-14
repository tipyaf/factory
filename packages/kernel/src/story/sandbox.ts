import { posix } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface SandboxInput {
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly readablePaths: readonly string[];
}

/**
 * The `sandbox` block of an agent run's settings. Every key is written out, even those whose default is already the
 * strict value, so that a new engine version that changes a default cannot weaken the policy. Pure.
 */
export function sandboxSettings(input: SandboxInput): Record<string, unknown> {
  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    excludedCommands: [],
    enableWeakerNestedSandbox: false,
    enableWeakerNetworkIsolation: false,
    filesystem: {
      denyRead: ["~/", "/private/var/folders", ...input.hiddenPaths],
      allowRead: [input.workdir, ...input.readablePaths],
      allowWrite: input.workdir === input.root ? [] : [input.workdir],
      denyWrite: [input.root, ...input.hiddenPaths],
    },
    network: { allowedDomains: [], strictAllowlist: true, allowUnixSockets: [], allowAllUnixSockets: false, allowLocalBinding: false },
  };
}

/** `ENGINE_SANDBOX_UNAVAILABLE` unless the platform is macOS and `/usr/bin/sandbox-exec` exists. Pure. */
export function sandboxProblems(input: { readonly platform: string; readonly sandboxExec: boolean }): Problem[] {
  if (input.platform !== "darwin") {
    return [problem("ENGINE_SANDBOX_UNAVAILABLE", `the platform is ${input.platform}; agents run only in the macOS sandbox`, 1)];
  }
  if (!input.sandboxExec) {
    return [problem("ENGINE_SANDBOX_UNAVAILABLE", "/usr/bin/sandbox-exec is missing; agents run only in the macOS sandbox", 1)];
  }
  return [];
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

const SECRET_FOLDERS = [".ssh", ".gnupg", ".aws", ".claude", ".config/gh", ".config/git"];
const EXACT_OR_ABOVE_FOLDERS = [".config", ".local/share"];

function reason(home: string, path: string): string | null {
  if (!posix.isAbsolute(path)) return "it is not absolute";
  if (path === "/" || isInside(home, path)) return "it is the root, the home folder or a folder above it";
  const library = posix.join(home, "Library");
  const pnpm = posix.join(library, "pnpm");
  if (isInside(path, library) && !isInside(path, pnpm)) {
    return "~/Library holds the keychains and every application's data; only ~/Library/pnpm is opened";
  }
  for (const name of EXACT_OR_ABOVE_FOLDERS) {
    if (isInside(posix.join(home, name), path)) return `it is ~/${name} or a folder above it`;
  }
  for (const name of SECRET_FOLDERS) {
    const folder = posix.join(home, name);
    if (isInside(path, folder) || isInside(folder, path)) return `it is, holds or is inside ~/${name}, a folder of secrets`;
  }
  return null;
}

/** One `ENGINE_SANDBOX_PATH_UNSAFE` for each path the policy must not open. Paths are compared normalised. Pure. */
export function pathProblems(input: { readonly home: string; readonly paths: readonly string[] }): Problem[] {
  const home = posix.normalize(input.home).replace(/(.)\/+$/, "$1");
  const problems: Problem[] = [];
  for (const path of input.paths) {
    const normalised = posix.normalize(path).replace(/(.)\/+$/, "$1");
    const why = reason(home, normalised);
    if (why !== null) problems.push(problem("ENGINE_SANDBOX_PATH_UNSAFE", `the sandbox must not open ${path}: ${why}`, 1));
  }
  return problems;
}
