import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import type net from "node:net";
import { join } from "node:path";
import { gated, keepGroup } from "../engine/running.ts";
import { AUDIT_ALLOW_FILE, auditProblems } from "../check/audit.ts";
import type { KernelCheck } from "../check/box-checks.ts";
import { auditSandbox } from "../check/box-install.ts";
import {
  batchBlobs,
  gitleaksArgs,
  gitleaksProblems,
  isSubmodule,
  KERNEL_TREE_LIMIT,
  kernelProblem,
  supplyModeProblems,
  treeEntries,
  type KernelResult,
  type TreeEntry,
  type TreeFile,
} from "../check/box-kernel.ts";
import { findSecrets, SECRET_ALLOW_FILE, secretProblems, secretRules } from "../check/secrets.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { gitSafetyArgs } from "../story/worktree-git.ts";
import { startRegistryProxy } from "./box-install.ts";
import { scanCommits, type GitRunner } from "./email-scan.ts";
import { supplyChainOf } from "./supply-chain.ts";

const GITLEAKS = "/usr/local/bin/gitleaks";
const MAX_OUTPUT = 64 * 1024 * 1024;
/** Room for the header of each object in the answer of `cat-file`. */
const HEADER_BYTES = 128;
const PLAIN_MODES = ["100644", "100755"];

export interface KernelCheckPorts {
  audit(folder: string, timeoutMs: number): Promise<{ report: string | undefined; timedOut: boolean }>;
  gitleaks(args: readonly string[], cwd: string, timeoutMs: number): Promise<{ code: number; log: string; timedOut: boolean }>;
}

interface RunOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly capture: "stdout" | "stderr";
  readonly maxBytes: number;
  readonly input?: string;
}

interface Ran {
  /** `null` when the process did not end by itself. */
  readonly code: number | null;
  readonly output: Buffer;
  readonly timedOut: boolean;
}

/** Runs `file` in its own process group, and kills the group at the time limit or when the output is too long. */
function runBounded(file: string, args: readonly string[], options: RunOptions): Promise<Ran> {
  return gated(() => new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: [
        options.input === undefined ? "ignore" : "pipe",
        options.capture === "stdout" ? "pipe" : "ignore",
        options.capture === "stderr" ? "pipe" : "ignore",
      ],
    });
    keepGroup(child);
    const chunks: Buffer[] = [];
    let length = 0;
    let timedOut = false;
    let cut = false;
    const stream = options.capture === "stdout" ? child.stdout : child.stderr;
    const stop = (): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has already ended.
      }
      stream?.destroy();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, options.timeoutMs);
    stream?.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length <= options.maxBytes) {
        chunks.push(chunk);
        return;
      }
      cut = true;
      stop();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: cut || timedOut ? null : code, output: Buffer.concat(chunks), timedOut });
    });
    // A process that ends before it has read its input is judged by its exit code.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(options.input);
  }));
}

class GitFailure extends Error {
  readonly timedOut: boolean;
  constructor(command: string, timedOut: boolean) {
    super(`git ${command} failed, or an object is missing, cut or too large`);
    this.timedOut = timedOut;
  }
}

async function objectGit(args: readonly string[], clone: string, timeoutMs: number, maxBytes: number, input?: string): Promise<Buffer> {
  const ran = await runBounded("git", [...gitSafetyArgs("/dev/null"), "--no-replace-objects", ...args], {
    cwd: clone,
    env: process.env,
    timeoutMs,
    capture: "stdout",
    maxBytes,
    ...(input === undefined ? {} : { input }),
  }).catch(() => {
    throw new GitFailure(args[0] ?? "", false);
  });
  if (ran.code !== 0) throw new GitFailure(args[0] ?? "", ran.timedOut);
  return ran.output;
}

async function entriesOf(args: readonly string[], clone: string, timeoutMs: number): Promise<TreeEntry[]> {
  const entries = treeEntries((await objectGit(["ls-tree", "-z", ...args], clone, timeoutMs, MAX_OUTPUT)).toString("utf8"));
  if (entries === undefined) throw new GitFailure("ls-tree", false);
  return entries;
}

async function treeFiles(sha: string, clone: string, timeoutMs: number): Promise<TreeFile[]> {
  const entries = await entriesOf(["-r", "--full-tree", sha], clone, timeoutMs);
  const oids = [...new Set(entries.filter((entry) => !isSubmodule(entry)).map((entry) => entry.oid))];
  const input = oids.map((oid) => `${oid}\n`).join("");
  const answer = await objectGit(["cat-file", "--batch"], clone, timeoutMs, KERNEL_TREE_LIMIT + oids.length * HEADER_BYTES, input);
  const blobs = batchBlobs(answer, oids);
  const size = [...(blobs?.values() ?? [])].reduce((total, blob) => total + blob.length, 0);
  if (blobs === undefined || size > KERNEL_TREE_LIMIT) throw new GitFailure("cat-file", false);
  const texts = new Map([...blobs].map(([oid, blob]) => [oid, blob.toString("utf8")] as const));
  return entries.map((entry) => ({ path: entry.path, mode: entry.mode, text: isSubmodule(entry) ? "" : (texts.get(entry.oid) ?? "") }));
}

const gitProblem = (error: GitFailure): KernelResult => ({ problems: [problem("BOX_KERNEL_GIT", error.message, 1)], timedOut: error.timedOut });

/** One file per entry of the tree of `sha`, read from git objects only. */
export async function readTree(sha: string, clone: string, timeoutMs: number): Promise<{ files: TreeFile[] } | KernelResult> {
  try {
    return { files: await treeFiles(sha, clone, timeoutMs) };
  } catch (error) {
    if (error instanceof GitFailure) return gitProblem(error);
    throw error;
  }
}

/** The bytes of the file at `path` in `commit`; `undefined` when there is none or it is not a plain file. */
async function plainFile(commit: string, path: string, clone: string, timeoutMs: number): Promise<Buffer | undefined> {
  const [entry] = await entriesOf([commit, "--", path], clone, timeoutMs);
  if (entry === undefined || !PLAIN_MODES.includes(entry.mode)) return undefined;
  return objectGit(["cat-file", "blob", entry.oid], clone, timeoutMs, KERNEL_TREE_LIMIT);
}

interface KernelInput {
  readonly sha: string;
  readonly main: string;
  readonly clone: string;
  readonly folder: string;
  readonly today: string;
}

type Runner = (input: KernelInput, timeoutMs: number, ports: KernelCheckPorts) => Promise<KernelResult>;

const done = (problems: readonly Problem[], timedOut = false): KernelResult => ({ problems: [...problems], timedOut });

/** The commits of `sha` that `main` does not reach, read from git objects; a call that fails is a problem of the scan. */
async function emailScan(sha: string, main: string, clone: string, timeoutMs: number): Promise<KernelResult> {
  let timedOut = false;
  const run: GitRunner = async (args) => {
    const ran = await runBounded("git", [...gitSafetyArgs("/dev/null"), ...args], {
      cwd: clone,
      env: process.env,
      timeoutMs,
      capture: "stdout",
      maxBytes: MAX_OUTPUT,
    }).catch(() => undefined);
    timedOut ||= ran?.timedOut === true;
    return { code: ran?.code ?? 1, stdout: ran?.output.toString("utf8") ?? "" };
  };
  const problems = await scanCommits(run, { head: sha, without: [main] });
  return done(problems, timedOut);
}

const secrets: Runner = async ({ sha, main, clone, today }, timeoutMs) => {
  const allow = await plainFile(main, SECRET_ALLOW_FILE, clone, timeoutMs);
  const loaded = secretRules({ env: {}, allowText: allow?.toString("utf8"), today });
  const emails = await emailScan(sha, main, clone, timeoutMs);
  if ("problems" in loaded) return done([...loaded.problems, ...emails.problems], emails.timedOut);
  const files = await treeFiles(sha, clone, timeoutMs);
  const inputs = files.map(({ path, text }) => ({ name: path, file: true, line: 1, text }));
  return done([...secretProblems(findSecrets(inputs, loaded.rules)), ...emails.problems], emails.timedOut);
};

const supplyChain: Runner = async ({ sha, clone }, timeoutMs) => {
  const files = await treeFiles(sha, clone, timeoutMs);
  const invalid = supplyModeProblems(files);
  const unread = new Set(invalid.map((item) => item.path));
  const texts = new Map(files.filter((file) => !unread.has(file.path) && !isSubmodule(file)).map((file) => [file.path, file.text] as const));
  const checked = await supplyChainOf(
    files.map((file) => file.path),
    (path) => Promise.resolve(texts.get(path)),
  );
  return done([...invalid, ...checked.problems]);
};

const audit: Runner = async ({ sha, main, clone, folder, today }, timeoutMs, ports) => {
  const lockfile = await plainFile(sha, "pnpm-lock.yaml", clone, timeoutMs);
  if (lockfile === undefined) return done([problem("AUDIT_UNREADABLE", "pnpm-lock.yaml is not a file of the commit: nothing was audited", 1)]);
  const allow = await plainFile(main, AUDIT_ALLOW_FILE, clone, timeoutMs);
  const work = join(folder, "audit");
  await mkdir(work, { recursive: true, mode: 0o700 });
  await writeFile(join(work, "pnpm-lock.yaml"), lockfile, { flag: "wx" });
  const answer = await ports.audit(work, timeoutMs);
  return done(auditProblems({ report: answer.report, allowText: allow?.toString("utf8"), today }).problems, answer.timedOut);
};

const gitleaks: Runner = async ({ sha, main, clone, folder }, timeoutMs, ports) => {
  const text = await plainFile(main, ".gitleaks.toml", clone, timeoutMs);
  if (text === undefined) return done([problem("GITLEAKS_FAILED", "main has no .gitleaks.toml: gitleaks was not run", 1)]);
  const cwd = join(folder, "gitleaks");
  const config = join(folder, "gitleaks.toml");
  await mkdir(cwd, { recursive: true, mode: 0o700 });
  await writeFile(config, text, { flag: "wx" });
  const answer = await ports.gitleaks(gitleaksArgs({ clone, main, sha, config }), cwd, timeoutMs);
  return done(gitleaksProblems(answer), answer.timedOut);
};

const RUNNERS: Readonly<Record<KernelCheck["id"], Runner>> = { secrets, "supply-chain": supplyChain, audit, gitleaks };

/** Runs one check of the kernel on git objects; a check that fails to run is never a pass. */
export async function runKernelCheck(check: KernelCheck, input: KernelInput, ports: KernelCheckPorts): Promise<KernelResult> {
  let result: KernelResult;
  try {
    result = await RUNNERS[check.id](input, check.timeoutMin * 60_000, ports);
  } catch (error) {
    result = error instanceof GitFailure ? gitProblem(error) : done([problem("BOX_KERNEL_ERROR", error instanceof Error ? error.message : String(error), 1)]);
  }
  return { problems: result.problems.map((found) => kernelProblem(check.id, found)), timedOut: result.timedOut };
}

export interface KernelPortDeps {
  readonly platform: string;
  readonly pnpm: string;
  readonly home: string;
  readonly proxyDir: string;
  readonly connect: (host: string, port: number) => net.Socket;
}

/** The real ports: the audit in its sandbox behind the registry proxy, and the recipe's gitleaks. */
export function kernelPorts(deps: KernelPortDeps): KernelCheckPorts {
  return {
    async audit(folder, timeoutMs) {
      const socket = join(deps.proxyDir, "registry.sock");
      const sandbox = auditSandbox({ pnpm: deps.pnpm, work: folder, home: deps.home, socket }, deps.platform);
      if ("problems" in sandbox) throw new Error(sandbox.problems.map((item) => `${item.code}: ${item.message}`).join("; "));
      await mkdir(deps.proxyDir, { mode: 0o700 });
      let proxy: { close(): Promise<unknown> } | undefined;
      try {
        proxy = await startRegistryProxy(socket, deps.connect);
        const [command = "", ...args] = sandbox.argv;
        const ran = await runBounded(command, args, { cwd: folder, env: sandbox.env, timeoutMs, capture: "stdout", maxBytes: MAX_OUTPUT });
        return { report: ran.code === 0 || ran.code === 1 ? ran.output.toString("utf8") : undefined, timedOut: ran.timedOut };
      } finally {
        await proxy?.close().catch(() => undefined);
        await rm(deps.proxyDir, { recursive: true, force: true });
      }
    },
    async gitleaks(args, cwd, timeoutMs) {
      const env = { PATH: "/usr/bin:/bin", LC_ALL: "C", HOME: cwd, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
      const ran = await runBounded(GITLEAKS, args, { cwd, env, timeoutMs, capture: "stderr", maxBytes: MAX_OUTPUT });
      return { code: ran.code ?? 1, log: ran.output.toString("utf8"), timedOut: ran.timedOut };
    },
  };
}
