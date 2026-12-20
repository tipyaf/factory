#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { defaultRegistry } from "./commands.ts";
import { checkToolchain } from "../engine/toolchain.ts";
import { cleanup, guardCommand, release } from "../loop/schedule-guard.ts";
import { SCHEDULED_BY_ENV } from "../story/schedule-stop.ts";
import { findFactoryRoot } from "../spec/project.ts";
import { nodeFs } from "./node-fs.ts";
import { runCli } from "./run.ts";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};

process.on("exit", cleanup);

process.exitCode = await runCli(process.argv.slice(2), {
  registry: defaultRegistry(),
  io: { stdout: (text) => process.stdout.write(text), stderr: (text) => process.stderr.write(text) },
  version: manifest.version,
  checkToolchain,
  guard: async (name, args) => {
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root !== undefined) return guardCommand(root, name, args, process.env);
    Reflect.deleteProperty(process.env, SCHEDULED_BY_ENV);
    return [];
  },
  release,
});
