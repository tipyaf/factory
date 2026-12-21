import { readFileSync } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import { BOX_CLONE, BOX_RESULTS, BOX_WORK_PARENT, boxCheckOptions, boxCiProblems, boxCloneProblems, boxRepo } from "../../check/box-ci.ts";
import { BOX_PNPM } from "../../check/box-install.ts";
import { groupId, groupMembers, groupProblems, STATUS_TOKEN_FROM, STATUS_TOKEN_GROUP, STATUS_TOKEN_PATH } from "../../check/box-status.ts";
import { postStatus, readStatusToken } from "../../engine/box-status.ts";
import { boxGit, runBoxCi, type BoxCiPorts } from "../../loop/box-ci.ts";
import { installSpawn, runInstall } from "../../loop/box-install.ts";
import { runSandboxed } from "../../loop/sandboxed.ts";
import { problem } from "../../spec/common.ts";
import type { Problem } from "../../spec/read.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = "usage: fx box ci <sha> [--json]\n";

function report(context: CommandContext, exit: number, problems: readonly Problem[]): number {
  if (context.json) context.stdout(`${JSON.stringify({ ok: exit === 0, problems: problems.map(({ code, message, line }) => ({ code, message, line })) })}\n`);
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
export const boxCommand: Command = {
  name: "box",
  summary: "Check a commit in the box: box ci <sha> [--json]",
  async run(context) {
    const [sub, ...rest] = context.args;
    const json = context.json || rest.includes("--json");
    const args = rest.filter((arg) => arg !== "--json");
    const io = { ...context, json };
    if (sub !== "ci") {
      context.stderr(USAGE);
      return EXIT.usage;
    }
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
  },
};
