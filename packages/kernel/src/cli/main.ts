#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { defaultRegistry } from "./commands.ts";
import { checkToolchain } from "../engine/toolchain.ts";
import { runCli } from "./run.ts";

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  version: string;
};

process.exitCode = await runCli(process.argv.slice(2), {
  registry: defaultRegistry(),
  io: { stdout: (text) => process.stdout.write(text), stderr: (text) => process.stderr.write(text) },
  version: manifest.version,
  checkToolchain,
});
