// The program of a container, copied alone into the run folder: `node:` imports only.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";

/** What `call.json` of the run folder holds. */
export interface EntryCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly promptBytes: number;
  readonly nonce: string;
  readonly probeArgs: readonly string[];
}

/** The line the entry program prints before it reads its input. */
export interface EntryReport {
  readonly factory: "container-check";
  readonly sandbox: { readonly code: number; readonly output: string };
  readonly limits: { readonly memory: string | null; readonly pids: string | null; readonly cpu: string | null };
  readonly uid: number;
}

const CGROUP = "/sys/fs/cgroup";
const NO_RELAY = 96;
const SHORT_INPUT = 97;
const MEMORY_KILL = 98;
const KILLED = 137;

/** The exit code of the container from the engine's end and `memory.events`. Pure. */
export function entryExit(end: { readonly code: number | null; readonly signal: string | null }, memoryEvents: string | null): number {
  if (end.code === 0) return 0;
  const kills = /^oom_kill (\d+)$/m.exec(memoryEvents ?? "");
  if (kills !== null && Number(kills[1]) > 0) return MEMORY_KILL;
  if (end.code === null || [NO_RELAY, SHORT_INPUT, MEMORY_KILL, KILLED].includes(end.code)) return 1;
  return end.code;
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(`${CGROUP}/${file}`, "utf8").trim();
  } catch {
    return null;
  }
}

function probe(args: readonly string[]): EntryReport["sandbox"] {
  const result = spawnSync("/usr/bin/bwrap", [...args], { encoding: "utf8", timeout: 10_000 });
  const code = result.status ?? 1;
  const output = code === 0 ? result.stdout : [result.stderr, result.error?.message].filter(Boolean).join("");
  return { code, output: output.trim().slice(0, 300) };
}

function join(one: Socket, other: Socket): void {
  one.on("error", () => other.destroy());
  one.on("close", () => other.end(() => other.destroy()));
  one.pipe(other);
}

/** Joins each connection to `127.0.0.1:3128` to the proxy of the kernel; false when it cannot listen. */
function relay(): Promise<boolean> {
  const server = createServer({ allowHalfOpen: true }, (client) => {
    const proxy = connect({ path: "/run/factory/egress/proxy.sock", allowHalfOpen: true });
    join(client, proxy);
    join(proxy, client);
  });
  return new Promise((resolve) => {
    server.once("error", () => {
      resolve(false);
    });
    server.listen(3128, "127.0.0.1", () => {
      // the relay alone does not keep the program running
      server.unref();
      resolve(true);
    });
  });
}

async function readInput(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function main(): Promise<void> {
  const call = JSON.parse(readFileSync("/run/factory/call.json", "utf8")) as EntryCall;
  const started: { engine?: ReturnType<typeof spawn> } = {};
  // process 1 ignores a signal it has no handler for
  for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(name, () => {
      if (started.engine === undefined) process.exit(1);
      started.engine.kill(name);
    });
  }
  const temporary = call.env["CLAUDE_CODE_TMPDIR"];
  if (temporary !== undefined) mkdirSync(temporary, { recursive: true, mode: 0o700 });
  if (!(await relay())) {
    process.exitCode = NO_RELAY;
    return;
  }
  const report: EntryReport = {
    factory: "container-check",
    sandbox: probe(call.probeArgs),
    limits: { memory: readOrNull("memory.max"), pids: readOrNull("pids.max"), cpu: readOrNull("cpu.max") },
    uid: process.getuid?.() ?? -1,
  };
  process.stdout.write(`${JSON.stringify(report)}\n`);
  const prompt = await readInput();
  if (prompt.length < call.promptBytes) {
    process.exitCode = SHORT_INPUT;
    return;
  }
  const engine = spawn(call.command, [...call.args], { cwd: call.cwd, env: call.env, stdio: ["pipe", "inherit", "inherit"] });
  started.engine = engine;
  const end = (code: number | null, signal: string | null): void => {
    process.exit(entryExit({ code, signal }, readOrNull("memory.events")));
  };
  engine.on("error", (error) => {
    process.stderr.write(`${error.message}\n`);
    end(127, null);
  });
  engine.on("exit", end);
  engine.stdin.on("error", () => undefined);
  engine.stdin.end(prompt);
}

if (import.meta.main) await main();
