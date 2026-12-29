#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { defaultRegistry } from "./commands.ts";
import { readProcesses } from "../engine/process.ts";
import { endOnSignal } from "../engine/running.ts";
import { checkToolchain } from "../engine/toolchain.ts";
import { boxGuard, openRecord } from "../loop/box-guard.ts";
import { inBox } from "../loop/box-host.ts";
import { commandTempRoot } from "../story/sandbox.ts";
import { mainCheckout } from "../loop/clean.ts";
import { cleanup, guardCommand, release } from "../loop/schedule-guard.ts";
import { SCHEDULED_BY_ENV } from "../story/schedule-stop.ts";
import { keepsOwnStop } from "../story/process-tree.ts";
import { findFactoryRoot } from "../spec/project.ts";
import { nodeFs } from "./node-fs.ts";
import { runCli } from "./run.ts";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};

process.on("exit", cleanup);
if (!keepsOwnStop(process.argv.slice(2))) endOnSignal(readProcesses, cleanup);

process.exitCode = await runCli(process.argv.slice(2), {
  registry: defaultRegistry(),
  io: { stdout: (text) => process.stdout.write(text), stderr: (text) => process.stderr.write(text) },
  version: manifest.version,
  checkToolchain,
  guard: async (name, args) => {
    const home = homedir();
    const unsafe = await boxGuard(name, args, {
      env: process.env,
      home,
      tempRoot: commandTempRoot(realpathSync(tmpdir()), process.platform, realpathSync(home)),
      uid: process.getuid?.() ?? -1,
      inBox,
      openRecord,
      realpath,
      stderr: (line) => process.stderr.write(line),
    });
    if (unsafe.length > 0) return unsafe;
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    // `clean` acts on the main checkout from any worktree, so that checkout's sync and scheduler guard it.
    if (root !== undefined) return guardCommand(name === "clean" ? await mainCheckout(root) : root, name, args, process.env);
    Reflect.deleteProperty(process.env, SCHEDULED_BY_ENV);
    return [];
  },
  release,
});
