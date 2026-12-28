import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { lstat, readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import net from "node:net";
import os from "node:os";
import { join, resolve } from "node:path";
import { BOX_CLONE, BOX_RESULTS, BOX_WORK_PARENT, boxCheckOptions, boxCiProblems, boxCloneProblems, boxRepo } from "../../check/box-ci.ts";
import { boxHostRefusals, boxRecipe, boxScriptEnv, boxStatusProblems, parseBoxStatus, parseUpArgs, recipeVersion, upgradeAction } from "../../check/box-host.ts";
import { applyReach, pairOf, parseReachArgs, REACH_USAGE, reachProblem } from "../../check/box-reach.ts";
import { BOX_PNPM } from "../../check/box-install.ts";
import { groupId, groupMembers, groupProblems, STATUS_TOKEN_FROM, STATUS_TOKEN_GROUP, STATUS_TOKEN_PATH } from "../../check/box-status.ts";
import { postStatus, readStatusToken } from "../../engine/box-status.ts";
import { gated, keepGroup } from "../../engine/running.ts";
import { riskRecordPath, riskRecordReplaceable } from "../../loop/box-guard.ts";
import { boxGit, runBoxCi, type BoxCiPorts } from "../../loop/box-ci.ts";
import { boxHostRun, inBox, readReachFile, writeReachFile, type BoxRunOptions, type BoxRunResult } from "../../loop/box-host.ts";
import { installSpawn, runInstall } from "../../loop/box-install.ts";
import { kernelPorts } from "../../loop/box-kernel.ts";
import { runSandboxed } from "../../loop/sandboxed.ts";
import { problem } from "../../spec/common.ts";
import type { Problem } from "../../spec/read.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = "usage: fx box status [--json] | fx box ci <sha> [--json] | fx box up | fx box upgrade | fx box shell | fx box reach | fx box accept-risk\n";
const UP_USAGE = "usage: fx box up [--with-ollama] [--with-openrouter] [--forward-agent] [--status-token <file|->] [--new-inbox-key]\n";
const UPGRADE_USAGE = "usage: fx box upgrade\n";
const SHELL_USAGE = "usage: fx box shell [-- <command> [<argument> ...]]\n";

export interface BoxHostDeps {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly cwd: string;
  readonly boxDir: string;
  /** Only `accept-risk` uses these three: a missing terminal means a refusal. */
  readonly interactive?: boolean;
  confirm?(prompt: string): Promise<string | undefined>;
  now?(): string;
  inBox(): Promise<boolean>;
  run(command: string, args: readonly string[], options: BoxRunOptions): Promise<BoxRunResult>;
}

function report(context: CommandContext, exit: number, problems: readonly Problem[], extra: Record<string, number | null> = {}): number {
  if (context.json) context.stdout(`${JSON.stringify({ ok: exit === 0, ...extra, problems: problems.map(({ code, message, line }) => ({ code, message, line })) })}\n`);
  else for (const item of problems) context.stderr(`${item.code} ${item.message}\n`);
  return exit;
}

async function readToken(): Promise<{ token: string } | { problems: Problem[] }> {
  const groupText = await readFile("/etc/group", "utf8");
  const passwdText = await readFile("/etc/passwd", "utf8");
  const unsafe = groupProblems(groupMembers(groupText, passwdText, STATUS_TOKEN_GROUP));
  if (unsafe.length > 0) return { problems: unsafe.map((item) => problem(item.code, item.message, 0)) };
  const read = await readStatusToken(STATUS_TOKEN_PATH, STATUS_TOKEN_FROM, { uid: 0, gid: groupId(groupText, STATUS_TOKEN_GROUP) ?? -1 });
  return read.problems === undefined ? { token: read.token } : { problems: read.problems.map((item) => problem(item.code, item.message, 0)) };
}

function ports(repo: { owner: string; repo: string }, sha: string): BoxCiPorts {
  return {
    readToken,
    async post(status, token) {
      const posted = await postStatus(repo, sha, status, token, globalThis.fetch);
      return posted.problems === undefined ? { ok: true } : { problems: posted.problems.map((item) => problem(item.code, item.message, 0)) };
    },
    install: (work, store) =>
      runInstall(work, store, {
        platform: process.platform,
        pnpm: BOX_PNPM,
        home: os.homedir(),
        proxyDir: `${work}.proxy`,
        connect: (host, port) => net.connect({ host, port }),
        // the install waits at the gate and keeps its group here: the install files import no other kernel file
        spawn: (command, args, cwd, env, timeoutMs) => gated(() => installSpawn(command, args, cwd, env, timeoutMs, keepGroup)),
      }),
    kernel: kernelPorts({
      platform: process.platform,
      pnpm: BOX_PNPM,
      home: os.homedir(),
      proxyDir: `${BOX_WORK_PARENT}/${sha}.proxy`,
      connect: (host, port) => net.connect({ host, port }),
    }),
    async runCheck(check, work, projectText) {
      const result = await runSandboxed(check.command, [], work, boxCheckOptions(work, check, projectText));
      return { code: result.code, timedOut: result.timedOut === true, output: result.output };
    },
    now: () => new Date().toISOString(),
    bootId: () => readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(),
    pidAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return typeof error === "object" && error !== null && "code" in error && error.code === "EPERM";
      }
    },
  };
}

/** The problems of the folder the command runs in: the runner clone, with a `.git` folder. */
async function cloneProblems(): Promise<Problem[]> {
  const here = await realpath(process.cwd());
  const found = boxCloneProblems(here);
  if (found.length > 0) return found;
  const dotGit = await lstat(`${here}/.git`).catch(() => undefined);
  return dotGit?.isDirectory() === true ? [] : boxCloneProblems("");
}

/** `fx box ci <sha>` (REQ-048/S-5): checks a commit in the box and posts the commit statuses. */
async function runCi(context: CommandContext, rest: readonly string[]): Promise<number> {
    const json = context.json || rest.includes("--json");
    const args = rest.filter((arg) => arg !== "--json");
    const io = { ...context, json };
    const refused = boxCiProblems(args, process.platform, process.env);
    if (refused.length > 0) return report(io, EXIT.usage, refused);
    const wrongClone = await cloneProblems();
    if (wrongClone.length > 0) return report(io, EXIT.usage, wrongClone);
    const origin = await boxGit(["remote", "get-url", "origin"], BOX_CLONE);
    const repo = origin.code === 0 ? boxRepo(origin.stdout.trim()) : null;
    if (repo === null) return report(io, EXIT.usage, [problem("BOX_CI_REPO", "origin must be https://github.com/<owner>/<repo>", 1)]);
    const sha = args[0] ?? "";
    const outcome = await runBoxCi({ sha, repo, clone: BOX_CLONE, workParent: BOX_WORK_PARENT, results: BOX_RESULTS }, ports(repo, sha));
    return report(io, outcome.exit, outcome.problems);
}

function statusReport(context: CommandContext, input: { repo: number | null; box: number | null; problems: readonly Problem[] }): number {
  const exit = input.problems.length === 0 ? EXIT.ok : EXIT.problems;
  if (context.json) {
    const problems = input.problems.map(({ code, message, line }) => ({ code, message, line }));
    context.stdout(`${JSON.stringify({ ok: exit === 0, repo_recipe: input.repo, box_recipe: input.box, problems })}\n`);
  } else {
    context.stdout(`recipe: box ${input.box === null ? "none" : String(input.box)}, repository ${input.repo === null ? "unknown" : String(input.repo)}\n`);
    for (const item of input.problems) context.stdout(`${item.code} ${item.message}\n`);
  }
  return exit;
}

interface BoxState {
  readonly repo: number | null;
  readonly box: number | null;
  readonly problems: readonly Problem[];
}

/** The status of the box: the repository's recipe version, the box's, and the problems between them. */
async function readState(deps: BoxHostDeps): Promise<BoxState> {
  const versions = recipeVersion(await readFile(join(deps.boxDir, "versions.env"), "utf8").catch(() => ""));
  if ("problems" in versions) return { repo: null, box: null, problems: versions.problems };
  const ran = await deps.run(join(deps.boxDir, "host/box-status.sh"), [], { env: boxScriptEnv(deps.env, deps.cwd), cwd: deps.boxDir, capture: true });
  if (ran.code !== 0) return { repo: versions.version, box: null, problems: [problem("BOX_UNREACHABLE", "the box did not answer: run fx box up", 1)] };
  const facts = parseBoxStatus(ran.stdout);
  return { repo: versions.version, box: boxRecipe(facts), problems: boxStatusProblems(facts, versions.version) };
}

/** Runs `box-up.sh` with the arguments, then fails on any problem of the box status: the sandbox must work. */
async function runUpScript(deps: BoxHostDeps, context: CommandContext, args: readonly string[]): Promise<number> {
  const ran = await deps.run(join(deps.boxDir, "host/box-up.sh"), args, { env: boxScriptEnv(deps.env, deps.cwd), cwd: deps.boxDir, capture: false });
  if (ran.code !== 0) return ran.code;
  const after = await readState(deps);
  return after.problems.length === 0 ? EXIT.ok : report(context, EXIT.problems, after.problems);
}

/** The refusals and the usage of `up`, `upgrade` and `shell`; undefined when the command may go on. */
async function hostGate(deps: BoxHostDeps, context: CommandContext, rest: readonly string[], usage: string, wrongUsage: boolean): Promise<number | undefined> {
  const refused = boxHostRefusals({ env: deps.env, platform: deps.platform, insideBox: await deps.inBox() });
  if (refused.length > 0) return report(context, EXIT.problems, refused);
  if (wrongUsage || context.json || rest.includes("--json")) {
    context.stderr(usage);
    return EXIT.usage;
  }
  return undefined;
}

async function runUp(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  const parsed = parseUpArgs(rest, deps.cwd);
  const gate = await hostGate(deps, context, rest, UP_USAGE, "problems" in parsed);
  if (gate !== undefined || "problems" in parsed) return gate ?? EXIT.usage;
  const before = await readState(deps);
  if (before.problems.some((item) => item.code === "BOX_AHEAD")) return report(context, EXIT.problems, before.problems);
  return runUpScript(deps, context, parsed.args);
}

async function runUpgrade(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  const gate = await hostGate(deps, context, rest, UPGRADE_USAGE, rest.length > 0);
  if (gate !== undefined) return gate;
  const before = await readState(deps);
  const decision = upgradeAction(before.problems);
  if (decision.action === "refuse") return report(context, EXIT.problems, decision.problems);
  if (decision.action === "applied") {
    context.stdout(`recipe ${String(before.box)} already applied\n`);
    return EXIT.ok;
  }
  return runUpScript(deps, context, []);
}

async function runShell(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  const command = rest.slice(1);
  const wrongUsage = rest.length > 0 && (rest[0] !== "--" || command.length === 0);
  const gate = await hostGate(deps, context, rest, SHELL_USAGE, wrongUsage);
  if (gate !== undefined) return gate;
  const name = deps.env["FACTORY_BOX_NAME"] ?? "factory";
  const args = rest.length === 0 ? ["shell", name] : ["shell", name, "--", ...command];
  const ran = await deps.run("limactl", args, { env: boxScriptEnv(deps.env, deps.cwd), cwd: deps.boxDir, capture: false });
  if (ran.code === 127) return report(context, EXIT.problems, [problem("BOX_LIMACTL_MISSING", "limactl was not found: install Lima", 1)]);
  return ran.code;
}

async function runStatus(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  const json = context.json || rest.includes("--json");
  const io = { ...context, json };
  const refused = boxHostRefusals({ env: deps.env, platform: deps.platform, insideBox: await deps.inBox() });
  if (refused.length > 0) return report(io, EXIT.problems, refused, { repo_recipe: null, box_recipe: null });
  if (rest.some((arg) => arg !== "--json")) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const state = await readState(deps);
  return statusReport(io, { repo: state.repo, box: state.box, problems: state.problems });
}

const GATEWAY_PAIR = /^192\.168\.5\.2:([0-9]+)$/;

/** The reach list's lines that are entries, as written, without their line end. */
function reachEntries(text: string): string[] {
  return text.split("\n").map((line) => line.replace(/\r$/, "")).filter((line) => pairOf(line) !== "");
}

/** Text read as latin1 (one char per byte) shown as the UTF-8 it was written in. */
function asUtf8(text: string): string {
  return Buffer.from(text, "latin1").toString("utf8");
}

function reachReport(context: CommandContext, file: string, text: string, changed: boolean, problems: readonly Problem[], notes: readonly string[]): number {
  const exit = problems.length === 0 ? EXIT.ok : EXIT.problems;
  const pairs = reachEntries(text).map((line) => asUtf8(pairOf(line)));
  if (context.json) {
    context.stdout(`${JSON.stringify({ ok: exit === 0, file, pairs, changed, problems: problems.map(({ code, message, line }) => ({ code, message, line })) })}\n`);
    for (const item of problems) context.stderr(`${item.code} ${item.message}\n`);
    for (const note of notes) context.stderr(`${note}\n`);
  } else {
    for (const item of problems) context.stderr(`${item.code} ${item.message}\n`);
    for (const note of notes) context.stdout(`${note}\n`);
  }
  return exit;
}

/** `fx box reach list | add | remove` (REQ-051/S-3): edits the host's reach list; the box is not touched. */
async function runReach(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  const json = context.json || rest.includes("--json");
  const io = { ...context, json };
  const named = deps.env["FACTORY_BOX_REACH"];
  const file = named !== undefined && named !== "" ? resolve(deps.cwd, named) : join(deps.home, ".config", "factory-box", "reach.list");
  const refused = boxHostRefusals({ env: deps.env, platform: deps.platform, insideBox: await deps.inBox() });
  if (refused.length > 0) return reachReport(io, file, "", false, refused, []);
  const parsed = parseReachArgs(rest.filter((arg) => arg !== "--json"));
  if ("problem" in parsed) {
    context.stderr(REACH_USAGE);
    return EXIT.usage;
  }
  const read = await readReachFile(file);
  if ("unsafe" in read) return reachReport(io, file, "", false, [problem("BOX_REACH_UNSAFE", read.unsafe, 1)], []);
  const invalid = parsed.verb === "list" ? null : reachProblem(parsed.pair);
  if (invalid !== null) return reachReport(io, file, read.text, false, [invalid], []);
  if (parsed.verb === "list") return reachReport(io, file, read.text, false, [], json ? [] : reachEntries(read.text).map(asUtf8));
  const change = applyReach(read.text, parsed.verb, parsed.pair);
  if (change.problem !== null) return reachReport(io, file, read.text, false, [change.problem], []);
  if (!change.changed) return reachReport(io, file, read.text, false, [], json ? [] : [parsed.pair]);
  await writeReachFile(file, change.text);
  const gateway = GATEWAY_PAIR.exec(parsed.pair)?.[1];
  const warning = parsed.verb === "add" && gateway !== undefined ? [`warning: this is your computer's loopback port ${gateway}`] : [];
  return reachReport(io, file, change.text, true, [], [...warning, "applies at the next fx box up"]);
}

const ACCEPT_USAGE = "usage: fx box accept-risk\n";

/** `fx box accept-risk` (REQ-051/S-4): a person in a terminal accepts, once, that project code runs on this computer outside the box. */
async function runAcceptRisk(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  if (rest.length > 0 || context.json) {
    context.stderr(ACCEPT_USAGE);
    return EXIT.usage;
  }
  const refused = boxHostRefusals({ env: deps.env, platform: deps.platform, insideBox: await deps.inBox() });
  if (refused.length > 0) return report(context, EXIT.problems, refused);
  if (deps.interactive !== true) return report(context, EXIT.problems, [problem("BOX_RISK_NOT_INTERACTIVE", "fx box accept-risk needs a terminal on stdin and stdout", 1)]);
  context.stdout("Project code and agents will run on this computer, outside the box's walls; the sandbox still applies.\n");
  const answer = await deps.confirm?.("Type accept to accept this risk: ");
  if (answer?.trim() !== "accept") return report(context, EXIT.problems, [problem("BOX_RISK_NOT_CONFIRMED", "the risk was not accepted: nothing was written", 1)]);
  const file = riskRecordPath(deps.home);
  if (!(await riskRecordReplaceable(file))) return report(context, EXIT.problems, [problem("BOX_RISK_UNSAFE", `${file} is a link or not a regular file: remove it first`, 1)]);
  const acceptedAt = (deps.now ?? (() => new Date().toISOString()))();
  await writeReachFile(file, `${JSON.stringify({ format: 1, accepted_at: acceptedAt })}\n`);
  context.stdout(`risk accepted on this computer: ${file} at ${acceptedAt}\n`);
  return EXIT.ok;
}

/** Reads one line from stdin after showing the prompt; `undefined` at the end of input. */
function readLine(prompt: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const lines = createInterface({ input: process.stdin, output: process.stdout });
    lines.once("close", () => {
      resolve(undefined);
    });
    lines.question(prompt, (answer) => {
      resolve(answer);
      lines.close();
    });
  });
}

/** `fx box status`, `up`, `upgrade` and `shell` (REQ-051) and `fx box ci <sha>` (REQ-048/S-5). */
export function createBoxCommand(deps: BoxHostDeps): Command {
  return {
    name: "box",
    summary: "Check, start or enter the box, or check a commit in it: box status | up | upgrade | shell | reach | accept-risk | ci <sha>",
    async run(context) {
      const [sub, ...rest] = context.args;
      if (sub === "ci") return runCi(context, rest);
      if (sub === "status") return runStatus(deps, context, rest);
      if (sub === "up") return runUp(deps, context, rest);
      if (sub === "upgrade") return runUpgrade(deps, context, rest);
      if (sub === "shell") return runShell(deps, context, rest);
      if (sub === "reach") return runReach(deps, context, rest);
      if (sub === "accept-risk") return runAcceptRisk(deps, context, rest);
      context.stderr(USAGE);
      return EXIT.usage;
    },
  };
}

/** The real `fx box`: the repository's `box/` folder is found from this file, never from the working directory. */
export const boxCommand: Command = createBoxCommand({
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  cwd: process.cwd(),
  boxDir: fileURLToPath(new URL("../../../../../box", import.meta.url)),
  interactive: process.stdin.isTTY && process.stdout.isTTY,
  inBox,
  confirm: readLine,
  now: () => new Date().toISOString(),
  run: boxHostRun,
});
