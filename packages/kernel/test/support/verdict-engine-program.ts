/**
 * A program: `<config> <arguments of claude>`. REQ-083/S-1, a stand-in `claude` for verifications that run at once: it
 * writes its verdict to the path that its own prompt names. `verdict-engine.ts` makes its config.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { NAMED_PATH, type EngineConfig } from "./verdict-engine.ts";

const WAIT_MS = 60_000;

const [file = "", ...args] = process.argv.slice(2);
const config = JSON.parse(readFileSync(file, "utf8")) as EngineConfig;
if (args.includes("--version")) {
  process.stdout.write(`${config.version} (Claude Code)\n`);
  process.exit(0);
}
const prompt = readFileSync(0, "utf8");
const first = prompt.split("\n")[0] ?? "";
const run = config.runs.find((item) => first.includes(item.match));
if (run === undefined) throw new Error(`no run for the prompt: ${first}`);
const path = NAMED_PATH.exec(prompt)?.[1] ?? ".fx/verdict.yaml";
appendFileSync(config.log, `${JSON.stringify({ name: run.name, args, prompt, path })}\n`);
if (run.verdict !== undefined) {
  mkdirSync(dirname(join(process.cwd(), path)), { recursive: true });
  writeFileSync(join(process.cwd(), path), run.verdict);
}
writeFileSync(join(config.folder, run.name), "");
const end = Date.now() + WAIT_MS;
while (!(run.until ?? []).every((name) => existsSync(join(config.folder, name)))) {
  if (Date.now() > end) throw new Error(`${run.name} waited too long`);
  await sleep(20);
}
process.stdout.write(readFileSync(config.output, "utf8"));
