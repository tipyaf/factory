import { readFileSync } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import net from "node:net";
import os from "node:os";
import { join } from "node:path";
import { BOX_CLONE, BOX_RESULTS, BOX_WORK_PARENT, boxCheckOptions, boxCiProblems, boxCloneProblems, boxRepo } from "../../check/box-ci.ts";
import { boxHostRefusals, boxRecipe, boxScriptEnv, boxStatusProblems, parseBoxStatus, recipeVersion } from "../../check/box-host.ts";
import { BOX_PNPM } from "../../check/box-install.ts";
import { groupId, groupMembers, groupProblems, STATUS_TOKEN_FROM, STATUS_TOKEN_GROUP, STATUS_TOKEN_PATH } from "../../check/box-status.ts";
import { postStatus, readStatusToken } from "../../engine/box-status.ts";
import { boxGit, runBoxCi, type BoxCiPorts } from "../../loop/box-ci.ts";
import { boxHostRun, inBox, type BoxRunOptions, type BoxRunResult } from "../../loop/box-host.ts";
import { installSpawn, runInstall } from "../../loop/box-install.ts";
import { runSandboxed } from "../../loop/sandboxed.ts";
import { problem } from "../../spec/common.ts";
import type { Problem } from "../../spec/read.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = "usage: fx box status [--json] | fx box ci <sha> [--json]\n";

export interface BoxHostDeps {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly cwd: string;
  readonly boxDir: string;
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
        spawn: installSpawn,
      }),
    async runCheck(check, work, projectText) {
      const result = await runSandboxed(check.command, [], work, boxCheckOptions(work, check, projectText));
      return { code: result.code, timedOut: result.timedOut === true };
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

async function runStatus(deps: BoxHostDeps, context: CommandContext, rest: readonly string[]): Promise<number> {
  const json = context.json || rest.includes("--json");
  const io = { ...context, json };
  const refused = boxHostRefusals({ env: deps.env, platform: deps.platform, insideBox: await deps.inBox() });
  if (refused.length > 0) return report(io, EXIT.problems, refused, { repo_recipe: null, box_recipe: null });
  if (rest.some((arg) => arg !== "--json")) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const versions = recipeVersion(await readFile(join(deps.boxDir, "versions.env"), "utf8").catch(() => ""));
  if ("problems" in versions) return statusReport(io, { repo: null, box: null, problems: versions.problems });
  const ran = await deps.run(join(deps.boxDir, "host/box-status.sh"), [], { env: boxScriptEnv(deps.env, deps.cwd), cwd: deps.boxDir, capture: true });
  if (ran.code !== 0) {
    const unreachable = problem("BOX_UNREACHABLE", "the box did not answer: run fx box up", 1);
    return statusReport(io, { repo: versions.version, box: null, problems: [unreachable] });
  }
  const facts = parseBoxStatus(ran.stdout);
  return statusReport(io, { repo: versions.version, box: boxRecipe(facts), problems: boxStatusProblems(facts, versions.version) });
}

/** `fx box status` (REQ-051/S-1) and `fx box ci <sha>` (REQ-048/S-5). */
export function createBoxCommand(deps: BoxHostDeps): Command {
  return {
    name: "box",
    summary: "Check the box or a commit in it: box status [--json] | box ci <sha> [--json]",
    async run(context) {
      const [sub, ...rest] = context.args;
      if (sub === "ci") return runCi(context, rest);
      if (sub === "status") return runStatus(deps, context, rest);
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
  inBox,
  run: boxHostRun,
});
