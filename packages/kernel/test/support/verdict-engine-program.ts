/**
 * A program: `<config> <arguments of claude>`. REQ-083/S-1, a stand-in `claude` for verifications that run at once: it
 * writes its verdict to the path that its own prompt names. `verdict-engine.ts` makes its config.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { EngineConfig } from "./verdict-engine.ts";

const WAIT_MS = 60_000;
/** The line that ends the prompt of a run whose verdict file is not `.fx/verdict.yaml`. */
const NAMED_PATH = /\nWrite the verdict to (\S+), not to \.fx\/verdict\.yaml\.\n?$/;

const [file = "", ...args] = process.argv.slice(2);
const config = JSON.parse(readFileSync(file, "utf8")) as EngineConfig;
if (args.includes("--version")) {
  process.stdout.write(`${config.version} (Claude Code)\n`);
  process.exit(0);
}

/** Waits for these files; with `patienceMs` it goes on after that time, else a wait that is too long is an error. */
async function waitFor(names: readonly string[], patienceMs?: number): Promise<void> {
  const end = Date.now() + (patienceMs ?? WAIT_MS);
  while (!names.every((name) => existsSync(join(config.folder, name)))) {
    if (Date.now() > end) {
      if (patienceMs !== undefined) return;
      throw new Error(`a run waited too long for ${names.join(", ")}`);
    }
    await sleep(20);
  }
}

const prompt = readFileSync(0, "utf8");
const first = prompt.split("\n")[0] ?? "";
const run = config.runs.find((item) => first.includes(item.match));
if (run === undefined) throw new Error(`no run for the prompt: ${first}`);
const path = NAMED_PATH.exec(prompt)?.[1] ?? ".fx/verdict.yaml";
appendFileSync(config.log, `${JSON.stringify({ name: run.name, pid: process.pid, args, prompt, path })}\n`);
await waitFor(run.after ?? []);
if (run.verdict !== undefined) {
  mkdirSync(dirname(join(process.cwd(), path)), { recursive: true });
  writeFileSync(join(process.cwd(), path), run.verdict);
}
writeFileSync(join(config.folder, run.name), "");
await waitFor(run.until ?? [], run.patienceMs);
process.stdout.write(readFileSync(config.output, "utf8"));
