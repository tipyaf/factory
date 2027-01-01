import { posix } from "node:path";
import { proofEnv, withBlockedRegistry } from "../engine/env.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { MACHINE_MARK } from "./machine-turn.ts";

export { REGISTRY_BLOCKED, withBlockedRegistry } from "../engine/env.ts";

/** The merged environment of a command: `base` then `extra`, with the registry blocked whatever either holds. Pure. */
export function commandEnv(base: Readonly<Record<string, string | undefined>>, extra: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return withBlockedRegistry({ ...base, ...extra }) as Record<string, string>;
}

const PNPM_OFFLINE_ERRORS = ["ERR_PNPM_NO_OFFLINE_TARBALL", "ERR_PNPM_NO_OFFLINE_META"];

/** The package an offline install lacks, read from pnpm's texts. Pure. */
function missingPackage(output: string): string {
  const meta = /Failed to resolve (\S+) in package mirror/.exec(output);
  if (meta?.[1] !== undefined) return meta[1];
  const url = /may be downloaded from (\S+?)\.?(?:\s|$)/.exec(output)?.[1];
  const tarball = url === undefined ? null : /^https?:\/\/[^/]+\/(?:[^@/][^/]*\/)*((?:@[^/]+\/)?[^/]+)\/-\/([^/]+)\.tgz$/.exec(url);
  if (tarball?.[1] === undefined || tarball[2] === undefined) return "an unknown package";
  const name = tarball[1];
  const base = name.slice(name.lastIndexOf("/") + 1);
  if (!tarball[2].startsWith(`${base}-`)) return "an unknown package";
  return `${name}@${tarball[2].slice(base.length + 1)}`;
}

/** The `INSTALL_NEEDS_NETWORK` line when an offline install lacks a package, else `null`; with `boxEntry` it names the box's registry window. Pure. */
export function installFailure(output: string, worktree: string, store: string, boxEntry?: string): string | null {
  if (!PNPM_OFFLINE_ERRORS.some((code) => output.includes(code))) return null;
  const where = boxEntry === undefined ? "outside the sandbox" : "in the box's registry window";
  const command =
    boxEntry === undefined
      ? `env -i HOME="$HOME" PATH="$(dirname "$(command -v pnpm)"):/usr/bin:/bin" pnpm install --frozen-lockfile --ignore-scripts --store-dir="${store}" --registry=https://registry.npmjs.org/ --config.manage-package-manager-versions=false`
      : `node "${boxEntry}" "${worktree}" "${store}"`;
  return (
    `INSTALL_NEEDS_NETWORK: the install needs ${missingPackage(output)} from the registry, which agents and checks never reach; ` +
    `the orchestrator installs it ${where}: review the diff in "${worktree}" (a change there to an npm or pnpm config file is a question to the user, and no install runs), ` +
    `then run '${command}' there, ` +
    "then run the check again"
  );
}

export interface SandboxInput {
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly readablePaths: readonly string[];
  readonly protectedPaths?: readonly string[] | undefined;
  readonly platform: string;
  readonly uid: number | undefined;
}

/** Where the run's temporary folders are made: `/tmp/` on Linux, `/private/tmp/` elsewhere. Pure. */
export function tempParent(platform: string): string {
  return platform === "linux" ? "/tmp/" : "/private/tmp/";
}

/** The folders read-denied besides the home folder and the hidden paths: the user's runtime folder on Linux, `/private/var/folders` elsewhere. Pure. */
function deniedTempFolders(platform: string, uid: number | undefined): string[] {
  if (platform !== "linux") return ["/private/var/folders"];
  return [uid === undefined ? "/run/user" : `/run/user/${String(uid)}`];
}

/**
 * The `sandbox` block of an agent run's settings. Every key of the policy is written out, even those whose default is already
 * the strict value, so that a new engine version that changes a default cannot weaken it. The engine's other keys
 * keep its defaults: REQ-026/S-1 says what to read when the pin moves. Pure.
 */
export function sandboxSettings(input: SandboxInput): Record<string, unknown> {
  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: false,
    excludedCommands: [],
    enableWeakerNestedSandbox: false,
    enableWeakerNetworkIsolation: false,
    filesystem: {
      denyRead: ["~/", ...deniedTempFolders(input.platform, input.uid), ...input.hiddenPaths],
      allowRead: [input.workdir, ...input.readablePaths],
      allowWrite: input.workdir === input.root ? [] : [input.workdir],
      denyWrite: [input.root, ...input.hiddenPaths, ...(input.protectedPaths ?? [])],
    },
    network: { allowedDomains: [], strictAllowlist: true, allowUnixSockets: [], allowAllUnixSockets: false, allowLocalBinding: false },
  };
}

/** `ENGINE_SANDBOX_UNAVAILABLE` unless macOS has `/usr/bin/sandbox-exec` or Linux passes `linuxProblems`. Pure. */
export function sandboxProblems(input: SandboxFactsInput, use: SandboxUse): Problem[] {
  if (input.platform === "linux") return linuxProblems(input.linux, use);
  if (input.platform !== "darwin") {
    return [unavailable(`the platform is ${input.platform}; agents run only in the macOS or Linux sandbox`)];
  }
  if (input.sandboxExec) return [];
  // macOS without the Seatbelt tool
  return [unavailable("/usr/bin/sandbox-exec is missing; agents run only in the macOS sandbox")];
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

/** The folder `pnpm store path` printed when it is an absolute path the policy may open, by its real path too; else `undefined`. Pure. */
export function installStore(input: { readonly home: string; readonly printed: string; readonly real: string }): string | undefined {
  const store = input.printed.trim();
  if (store === "" || store.includes("\n") || !posix.isAbsolute(store)) return undefined;
  return pathProblems({ home: input.home, paths: [store, input.real] }).length === 0 ? store : undefined;
}

export interface CommandProfileInput {
  readonly home: string;
  readonly uid: number;
  readonly readablePaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly protectedPaths?: readonly string[] | undefined;
  /** The folder the command runs in: it writes inside, and never moves, removes or replaces the folder itself. */
  readonly workdir?: string | undefined;
}

export interface CommandSandboxInput extends CommandProfileInput, WithLinuxFacts {
  readonly platform: string;
  readonly sandboxExec: boolean;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly tempDir: string;
  readonly destinations?: Readonly<Record<string, DestinationKind>> | undefined;
  readonly hidden?: readonly string[] | undefined;
  /** The real path of each of the `GIT_FOLDERS`, read by the caller; a folder not named here is taken as its own real path. */
  readonly gitRealPaths?: Readonly<Record<string, string>> | undefined;
}

export interface HiddenInput {
  readonly platform: string;
  readonly mode: "profile" | "inherit";
  readonly hidden: readonly string[];
  readonly used: readonly string[];
}

/** One problem at most for each hidden path: hidden paths need the Linux profile sandbox, an absolute normalized path other than `/`, and no overlap with a used path. Pure. */
export function hiddenProblems(input: HiddenInput): Problem[] {
  if (input.hidden.length === 0) return [];
  if (input.platform !== "linux" || input.mode !== "profile") return [problem("ENGINE_SANDBOX_HIDDEN_UNSUPPORTED", "hidden paths need the Linux command sandbox", 1)];
  const problems: Problem[] = [];
  for (const path of input.hidden) {
    if (!posix.isAbsolute(path) || posix.normalize(path) !== path || path.endsWith("/")) {
      problems.push(problem("ENGINE_SANDBOX_HIDDEN_INVALID", `${path} must be an absolute normalized path other than /`, 1));
    } else if (input.used.some((used) => isInside(path, used) || isInside(used, path))) {
      problems.push(problem("ENGINE_SANDBOX_HIDDEN_INVALID", `${path} holds or lies inside a path the command uses`, 1));
    }
  }
  return problems;
}

export type DestinationKind = "plain" | "link" | "unreadable" | "missing";

export type CommandSandbox = { readonly argv: string[]; readonly env: Record<string, string> } | { readonly problems: Problem[] };

const MACH_NAMES = [
  "com.apple.system.logger",
  "com.apple.logd",
  "com.apple.system.notification_center",
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.bsd.dirhelper",
  "com.apple.distributed_notifications@Uv3",
  "com.apple.FontObjectsServer",
  "com.apple.fonts",
  "com.apple.lsd.mapdb",
  "com.apple.PowerManagement.control",
  "com.apple.coreservices.launchservicesd",
];

const SYSCTL_PREFIXES = ["hw.", "machdep.", "kern.proc.pgrp.", "kern.proc.pid."];

const SYSCTL_NAMES = [
  "kern.argmax",
  "kern.bootargs",
  "kern.hostname",
  "kern.maxfiles",
  "kern.maxfilesperproc",
  "kern.maxproc",
  "kern.ngroups",
  "kern.osproductversion",
  "kern.osrelease",
  "kern.ostype",
  "kern.osvariant_status",
  "kern.osversion",
  "kern.secure_kernel",
  "kern.usrstack64",
  "kern.version",
  "kern.proc.all",
  "vm.loadavg",
  "sysctl.proc_cputype",
  "security.mac.lockdown_mode_state",
  "kern.tcsm_available",
  "kern.tcsm_enable",
  "kern.willshutdown",
];

const IOCTL_DEVICES = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom", "/dev/tty", "/dev/dtracehelper"];
const WRITABLE_DEVICES = ["/dev/null", "/dev/zero", "/dev/tty"];

const quoted = (value: string): string => `"${value}"`;
const subpaths = (paths: readonly string[]): string => paths.map((path) => `(subpath ${quoted(path)})`).join(" ");

/** The folders above `path`, nearest first, without `/`. */
function foldersAbove(path: string): string[] {
  const folders: string[] = [];
  for (let folder = posix.dirname(path); folder !== "/" && folder !== "."; folder = posix.dirname(folder)) folders.push(folder);
  return folders;
}

/** The folders the profile does not read, but for the paths it opens again. */
const deniedReads = (input: CommandProfileInput): string[] => [input.home, "/private/var/folders", `/private/tmp/claude-${String(input.uid)}`];

/**
 * The Seatbelt profile of a story-loop command: nothing allowed but what a process needs to run, every file readable
 * but the home folder and the user's temporary folders (the given paths excepted), and writes to the writable paths.
 * No network, keychain or AppleEvent rule. Pure.
 */
export function commandProfile(input: CommandProfileInput): string {
  const opened = [...input.writablePaths, ...input.readablePaths];
  const above = [...new Set(opened.flatMap(foldersAbove))];
  const lines = [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow process-info* (target same-sandbox))",
    "(allow signal (target same-sandbox))",
    "(allow mach-priv-task-port (target same-sandbox))",
    "(allow user-preference-read)",
    `(allow mach-lookup ${MACH_NAMES.map((name) => `(global-name ${quoted(name)})`).join(" ")})`,
    "(allow ipc-posix-shm)",
    "(allow ipc-posix-sem)",
    '(allow iokit-open (iokit-registry-entry-class "IOSurfaceRootUserClient") (iokit-registry-entry-class "RootDomainUserClient") (iokit-user-client-class "IOSurfaceSendRight"))',
    "(allow iokit-get-properties)",
    "(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))",
    `(allow sysctl-read ${[...SYSCTL_PREFIXES.map((name) => `(sysctl-name-prefix ${quoted(name)})`), ...SYSCTL_NAMES.map((name) => `(sysctl-name ${quoted(name)})`)].join(" ")})`,
    '(allow sysctl-write (sysctl-name "kern.tcsm_enable"))',
    `(allow file-ioctl ${IOCTL_DEVICES.map((device) => `(literal ${quoted(device)})`).join(" ")})`,
    "(allow pseudo-tty)",
    "(allow file-read*)",
    `(deny file-read* ${subpaths(deniedReads(input))})`,
    `(allow file-read* ${subpaths([...input.writablePaths, ...input.readablePaths])})`,
  ];
  if (above.length > 0) lines.push(`(allow file-read-metadata ${above.map((folder) => `(literal ${quoted(folder)})`).join(" ")})`);
  lines.push(`(allow file-write* ${subpaths(input.writablePaths)} ${WRITABLE_DEVICES.map((device) => `(literal ${quoted(device)})`).join(" ")} (regex #"^/dev/fd/[0-9]+$") (regex #"^/dev/ttys[0-9]+$"))`);
  if (input.workdir !== undefined) lines.push(`(deny file-write-unlink file-write-create (literal ${quoted(input.workdir)}))`);
  const protectedPaths = input.protectedPaths ?? [];
  if (protectedPaths.length > 0) {
    lines.push(`(deny file-write* ${protectedPaths.map((path) => `(literal ${quoted(path)}) (subpath ${quoted(path)})`).join(" ")})`);
    const inside = (folder: string): boolean => input.writablePaths.some((writable) => folder !== writable && isInside(folder, writable));
    const unlink = [...new Set(protectedPaths.flatMap(foldersAbove).filter(inside))].filter((folder) => protectedPaths.some((path) => isInside(path, folder) && path !== folder));
    if (unlink.length > 0) lines.push(`(deny file-write-unlink file-write-create ${unlink.map((folder) => `(literal ${quoted(folder)})`).join(" ")})`);
  }
  return `${lines.join("\n")}\n`;
}

/** Whether `path` holds a character that could end a Seatbelt string or break the profile's text. */
function unsafeCharacter(path: string): boolean {
  for (let index = 0; index < path.length; index += 1) {
    const code = path.charCodeAt(index);
    if (code === 0x22 || code === 0x5c || code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

// The real git: in the sandbox, Apple's `/usr/bin/git` cannot write its cache and starts `xcodebuild` at each call.
export const GIT_FOLDERS: readonly string[] = ["/var/db/xcode_select_link/usr/libexec/git-core", "/Library/Developer/CommandLineTools/usr/libexec/git-core"];

/**
 * `path` with the folders of the real git just before its first `/usr/bin` entry, so an earlier git still wins. A folder
 * whose real path lies under a denied folder (an Xcode in the home folder) is left out: the program found there is killed.
 */
function gitBeforeLauncher(path: string, input: CommandSandboxInput): string {
  const entries = path.split(":");
  const at = entries.indexOf("/usr/bin");
  if (at === -1) return path;
  const denied = deniedReads(input);
  const readable = GIT_FOLDERS.filter((folder) => !denied.some((hidden) => isInside(input.gitRealPaths?.[folder] ?? folder, hidden)));
  return entries.toSpliced(at, 0, ...readable).join(":");
}

/**
 * The command that runs `argv` under the story-loop profile, with the clean environment of a proof command and a
 * temporary folder of its own; or the problems that forbid it. Pure.
 */
export function commandSandbox(input: CommandSandboxInput): CommandSandbox {
  const refused = sandboxProblems({ platform: input.platform, sandboxExec: input.sandboxExec, linux: input.linux }, "command");
  if (refused.length > 0) return { problems: refused };
  const problems: Problem[] = [];
  for (const path of [...input.readablePaths, ...input.writablePaths, ...(input.protectedPaths ?? [])]) {
    if (input.platform !== "linux" && unsafeCharacter(path)) problems.push(problem("ENGINE_SANDBOX_PATH_UNSAFE", `the sandbox must not open ${path}: it holds a quote, a backslash or a control character`, 1));
    else problems.push(...pathProblems({ home: input.home, paths: [path] }));
  }
  if (problems.length > 0) return { problems };
  const env = { ...withBlockedRegistry(proofEnv(input.env)), GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: input.tempDir, TMPDIR: input.tempDir, ...MACHINE_MARK };
  if (input.platform === "linux") {
    const unsafe = linuxDestinationProblems(input);
    return unsafe.length > 0 ? { problems: unsafe } : { argv: linuxArgv(input), env };
  }
  const path = (env as Readonly<Record<string, string | undefined>>)["PATH"];
  return {
    argv: ["/usr/bin/sandbox-exec", "-p", commandProfile(input), ...input.argv],
    env: path === undefined ? env : { ...env, PATH: gitBeforeLauncher(path, input) },
  };
}

const insideWritable = (path: string, writable: readonly string[]): boolean => writable.some((folder) => path !== folder && isInside(path, folder));

const depth = (path: string): number => path.split("/").length;

/** `paths` without repeats, parents first. */
const parentsFirst = (paths: readonly string[]): string[] => [...new Set(paths)].sort((a, b) => depth(a) - depth(b));

/** The paths of the lists that lie inside a writable path and that a mount would create or follow links to: each is refused when unchecked or a link. */
function linuxDestinationProblems(input: CommandSandboxInput): Problem[] {
  const destinations = input.destinations ?? {};
  const problems: Problem[] = [];
  for (const path of new Set([...input.readablePaths, ...input.writablePaths, ...(input.protectedPaths ?? [])])) {
    if (!insideWritable(path, input.writablePaths)) continue;
    const kind = destinations[path];
    if (kind === undefined) problems.push(problem("ENGINE_SANDBOX_PATH_UNSAFE", `${path} lies inside a writable path and its mount destination was not checked`, 1));
    else if (kind === "link") problems.push(problem("ENGINE_SANDBOX_PATH_UNSAFE", `the sandbox must not mount ${path}: a link lies on its way inside a writable path`, 1));
    else if (kind === "unreadable") problems.push(problem("ENGINE_SANDBOX_PATH_UNSAFE", `${path} cannot be checked: a folder on its way cannot be read`, 1));
  }
  return problems;
}

/** The bwrap command line of `input`: the mounts of its lists, then the command. The environment goes through `spawn`, never through argv. */
function linuxArgv(input: CommandSandboxInput): string[] {
  const destinations = input.destinations ?? {};
  const mountable = (path: string): boolean => destinations[path] !== "missing";
  const readable = parentsFirst(input.readablePaths).filter(mountable).flatMap((path) => ["--ro-bind-try", path, path]);
  const writable = parentsFirst(input.writablePaths).filter(mountable).flatMap((path) => ["--bind", path, path]);
  const protectedBinds = parentsFirst(input.protectedPaths ?? []).filter(mountable).flatMap((path) => ["--ro-bind", path, path]);
  return [
    BWRAP,
    ...bwrapBaseArgs(),
    "--tmpfs", input.home, "--tmpfs", "/tmp", "--tmpfs", "/var/tmp", "--tmpfs", "/run",
    ...readable,
    ...writable,
    ...protectedBinds,
    ...(input.hidden ?? []).flatMap((path) => ["--tmpfs", path]),
    ...(input.workdir === undefined ? [] : ["--chdir", input.workdir]),
    "--",
    ...input.argv,
  ];
}

export type PathKind = "dir" | "file" | "link" | "other" | "missing" | "unreadable";

/** One step of the way to a path: what `lstat` found there. */
export interface PathEntry {
  readonly path: string;
  readonly type: PathKind;
  readonly dev: number;
  readonly ino: number;
}

export type PathFacts = Readonly<Record<string, readonly PathEntry[]>>;

/** `link` when an entry on the way is a link, else `unreadable` when one cannot be read, else `missing` when the path itself is, else `plain`, for each path. Pure. */
export function destinationKinds(facts: PathFacts): Record<string, DestinationKind> {
  const kinds: Record<string, DestinationKind> = {};
  for (const [path, entries] of Object.entries(facts)) {
    if (entries.some((item) => item.type === "link")) kinds[path] = "link";
    else if (entries.some((item) => item.type === "unreadable")) kinds[path] = "unreadable";
    else kinds[path] = entries[entries.length - 1]?.type === "missing" ? "missing" : "plain";
  }
  return kinds;
}

export type Repair = { readonly unlink: string } | { readonly rm: string };

/** The protected paths a command changed, with the repair of each: a link is unlinked, never followed; anything else present is removed. Pure. */
export function protectedChange(before: PathFacts, after: PathFacts): { readonly problems: Problem[]; readonly repairs: Repair[]; readonly changed: string[] } {
  const problems: Problem[] = [];
  const repairs: Repair[] = [];
  const changedPaths: string[] = [];
  for (const [path, was] of Object.entries(before)) {
    const now = after[path] ?? [];
    const wasEntry = (entryPath: string): PathEntry | undefined => was.find((item) => item.path === entryPath);
    const changed = now.some((item) => {
      const old = wasEntry(item.path);
      if (item.type === "link" && old?.type !== "link") return true;
      if (item.type === "unreadable" && old?.type !== "unreadable") return true;
      return old !== undefined && old.type !== "missing" && (old.type !== item.type || old.dev !== item.dev || old.ino !== item.ino);
    }) || (was[was.length - 1]?.type === "missing" && now[now.length - 1]?.type !== "missing" && now.length > 0);
    if (!changed) continue;
    problems.push(problem("ENGINE_SANDBOX_PROTECTED_CHANGED", `the command changed the protected path ${path}`, 1));
    const link = now.find((item) => item.type === "link");
    changedPaths.push(path);
    const lastType = now[now.length - 1]?.type;
    if (link !== undefined) repairs.push({ unlink: link.path });
    else if (lastType !== "unreadable" && lastType !== "missing" && now.length > 0) repairs.push({ rm: path });
  }
  return { problems, repairs, changed: changedPaths };
}

export interface LinuxModeFacts {
  readonly problems: readonly Problem[];
  readonly uidMap: string | null;
  readonly homeEntries: number | null;
  readonly netInterfaces: readonly string[] | null;
}

/** How commands run in a process: with the profile, as they are inside an outer sandbox, or not at all. */
export type SandboxMode = { readonly kind: "profile" } | { readonly kind: "inherit" } | { readonly kind: "refused"; readonly problems: readonly Problem[] };

const INITIAL_UID_MAP = ["0", "0", "4294967295"];

function nestedInHiddenNamespaces(facts: LinuxModeFacts): boolean {
  if (facts.uidMap === null) return false;
  const lines = facts.uidMap.split("\n").filter((line) => line.trim() !== "");
  const initial = lines.length === 1 && (lines[0] ?? "").trim().split(/\s+/).join(" ") === INITIAL_UID_MAP.join(" ");
  const interfaces = facts.netInterfaces;
  return !initial && (facts.homeEntries === null || facts.homeEntries === 0) && interfaces !== null && interfaces.length === 1 && interfaces[0] === "lo";
}

/** `profile` when bwrap works; `inherit` only inside a user namespace that hides the home folder and has no network but `lo`; else `refused`. Pure. */
export function linuxMode(facts: LinuxModeFacts): SandboxMode {
  if (facts.problems.length === 0) return { kind: "profile" };
  return nestedInHiddenNamespaces(facts) ? { kind: "inherit" } : { kind: "refused", problems: facts.problems };
}

/** The interface names of the text of `/proc/self/net/dev`. Pure. */
export function netInterfaces(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split("\n").slice(2)) {
    if (line.trim() === "") continue;
    const colon = line.indexOf(":");
    names.push((colon >= 0 ? line.slice(0, colon) : line).trim());
  }
  return names;
}

/**
 * The folder commands make their temporary folder in. On Linux `/tmp` when `tmp` lies inside `home` (the sandbox hides it), else `tmp`;
 * elsewhere `/private/tmp` for the user's `/private/var/folders`, else `tmp`. Pure.
 */
export function commandTempRoot(tmp: string, platform: string, home: string): string {
  if (platform === "linux") return isInside(tmp, home) ? "/tmp" : tmp;
  return tmp === "/private/var/folders" || tmp.startsWith("/private/var/folders/") ? "/private/tmp" : tmp;
}

export interface ToolFacts {
  readonly path: string;
  readonly uid: number;
  readonly mode: number;
  readonly file: boolean;
}

export interface LinuxFacts {
  readonly bwrap: ToolFacts | null;
  readonly socat: ToolFacts | null;
  readonly version: string | null;
  readonly probe: { readonly code: number; readonly output: string; readonly nonce: string } | null;
  readonly agentTools?: { readonly bwrap: string | null; readonly socat: string | null; readonly unsafeEntry?: string } | undefined;
}

export interface SandboxFactsInput {
  readonly platform: string;
  readonly sandboxExec: boolean;
  readonly linux?: LinuxFacts | undefined;
}

export interface WithLinuxFacts {
  readonly linux?: LinuxFacts | undefined;
}

export type SandboxUse = "agent" | "command";

/** The arguments every bwrap command of the kernel starts with, before its own binds and the `--`. */
export function bwrapBaseArgs(): string[] {
  return ["--die-with-parent", "--new-session", "--unshare-all", "--cap-drop", "ALL", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"];
}

const BWRAP = "/usr/bin/bwrap";
const SOCAT = "/usr/bin/socat";
const MINIMUM_BWRAP = [0, 12, 0] as const;
const NAMESPACE_REFUSED = /setting up uid map: Permission denied|No permissions to create new namespace/;

const unavailable = (message: string): Problem => problem("ENGINE_SANDBOX_UNAVAILABLE", message, 1);

export function toolProblem(fixed: string, facts: ToolFacts | null): string | null {
  if (facts === null) return `${fixed} is missing`;
  if (posix.dirname(facts.path) !== "/usr/bin") return `${fixed} resolves to ${facts.path}, outside /usr/bin`;
  if (!facts.file || facts.uid !== 0 || (facts.mode & 0o022) !== 0) return `${facts.path} must be owned by root and not writable by others`;
  return null;
}

function probeProblem(probe: LinuxFacts["probe"]): string | null {
  if (probe === null) return `the ${BWRAP} probe did not run`;
  const first = probe.output.split("\n")[0] ?? "";
  if (probe.code !== 0) {
    const refused = NAMESPACE_REFUSED.test(probe.output)
      ? "; user namespaces are refused to bwrap: install the AppArmor profile of box/install.sh (/etc/apparmor.d/factory-bwrap)"
      : "";
    return `the ${BWRAP} probe failed with code ${String(probe.code)}: ${first}${refused}`;
  }
  return first === probe.nonce ? null : `the ${BWRAP} probe did not print its nonce`;
}

export function versionAtLeastMinimum(version: string | null): boolean {
  const match = version === null ? null : /^bubblewrap (\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) return false;
  const found = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let index = 0; index < 3; index += 1) {
    const diff = (found[index] ?? 0) - (MINIMUM_BWRAP[index] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

function agentToolProblems(linux: LinuxFacts): string[] {
  const tools = linux.agentTools;
  if (tools === undefined) return ["the agent's PATH lookup of bwrap and socat was not gathered"];
  if (tools.unsafeEntry !== undefined) {
    return [`the agent's PATH has the empty or relative entry "${tools.unsafeEntry}" before bwrap or socat; Claude Code would look there from the agent's folder`];
  }
  const messages: string[] = [];
  for (const [name, fixed, facts] of [["bwrap", BWRAP, linux.bwrap], ["socat", SOCAT, linux.socat]] as const) {
    const found = tools[name];
    if (facts === null || found === facts.path) continue;
    const resolved = facts.path === fixed ? "" : ` (${facts.path})`;
    messages.push(`Claude Code would run ${found ?? `no ${name}`}, not ${fixed}${resolved}`);
  }
  return messages;
}

function linuxProblems(linux: LinuxFacts | undefined, use: SandboxUse): Problem[] {
  if (linux === undefined) return [unavailable("the Linux sandbox facts were not gathered")];
  const messages = [toolProblem(BWRAP, linux.bwrap), toolProblem(SOCAT, linux.socat), probeProblem(linux.probe)].filter((message): message is string => message !== null);
  if (use === "agent") {
    if (!versionAtLeastMinimum(linux.version)) {
      messages.push(`agents need bubblewrap >= 0.12.0 on Linux (CVE-2026-87766); found ${linux.version ?? "no version"}; commands still run`);
    }
    messages.push(...agentToolProblems(linux));
  }
  return messages.map(unavailable);
}

/**
 * `ENGINE_SANDBOX_UNAVAILABLE` unless the platform has a usable sandbox: macOS with `/usr/bin/sandbox-exec`, or Linux with
 * root-owned `/usr/bin/bwrap` and `/usr/bin/socat` and a probe that ran inside bwrap. Pure.
 */
