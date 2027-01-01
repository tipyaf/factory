import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readDataPath } from "../db/data-folder.ts";
import { readList } from "../import/sources.ts";
import { parseCarried, parseProblemCodes, parseScheduleResult, type Carried, type Outcome } from "../rules/boundary.ts";
import { dataPathProblems } from "../rules/data-path.ts";
import { codeState, isRefusal, nextAction, NOTHING_TOLD, personLines, refusalLine, schedulerEnv, startProblems, takenOverEnd, turnWaitLines, type CodeState, type Installation } from "../rules/service.ts";

const TICK_MS = 250;
const STOP_MS = 30_000;
const READ_BYTES = 65_536;
/** Holds the pid that a `caffeinate` already watches, across the replacement of the code. */
const AWAKE = "FACTORY_SERVICE_AWAKE";
/** Holds the state of the loop across the replacement of the code. */
const CARRIED = "FACTORY_SERVICE_STATE";
const CORE_SRC = join(import.meta.dirname, "..");
const MAIN = join(import.meta.dirname, "main.ts");

interface ServiceOptions {
  readonly folder: string;
  readonly args: readonly string[];
  /** The umask of the person, which the scheduler and the new code get. */
  readonly umask: number;
}

function log(line: string): void {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
}

function kernelFolder(): string {
  return dirname(fileURLToPath(import.meta.resolve("@factory/kernel/package.json")));
}

function filesBelow(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Undefined while the files are being replaced and cannot all be read. */
function readInstallation(kernel: string): Installation | undefined {
  try {
    const sources = createHash("sha256");
    for (const path of [CORE_SRC, join(kernel, "src"), join(kernel, "bin")].flatMap(filesBelow)) {
      const bytes = readFileSync(path);
      sources.update(`${path}\0${String(bytes.length)}\0`).update(bytes);
    }
    const lockfile = createHash("sha256").update(readFileSync(join(kernel, "..", "..", "pnpm-lock.yaml"))).digest("hex");
    return { lockfile, sources: sources.digest("hex") };
  } catch {
    return undefined;
  }
}

function signatureOf(path: string): string {
  try {
    const stats = statSync(path, { bigint: true });
    return `${path}:${String(stats.size)}:${String(stats.mtimeNs)}:${String(stats.ino)}`;
  } catch {
    return `${path}:absent`;
  }
}

function watchedFiles(checkout: string): { readonly state: string; readonly all: string } {
  const factory = join(checkout, ".factory");
  let names: string[] = [];
  try {
    names = readdirSync(join(factory, "state")).filter((name) => name.endsWith(".jsonl")).sort();
  } catch {
    // No state folder yet: its first file is a change.
  }
  const state = names.map((name) => signatureOf(join(factory, "state", name))).join("\n");
  const others = ["backlog.yaml", "project.yaml"].map((name) => signatureOf(join(factory, name)));
  return { state, all: [state, ...others].join("\n") };
}

function ended(child: ChildProcess): Promise<number | null> {
  return new Promise((done) => {
    child.once("close", (code) => {
      done(code);
    });
    child.once("error", () => {
      done(null);
    });
  });
}

function keepAwake(): void {
  if (process.platform !== "darwin" || process.env[AWAKE] === String(process.pid)) return;
  const child = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore", detached: true });
  child.on("error", () => {
    log("caffeinate did not start");
  });
  child.unref();
  process.env[AWAKE] = String(process.pid);
}

/** A new private file that takes the place of the one at this path. */
function privateFile(path: string): { readonly writer: number; readonly reader: number } {
  const temporary = `${path}.${String(process.pid)}`;
  rmSync(temporary, { force: true });
  const writer = openSync(temporary, "wx", 0o600);
  const reader = openSync(temporary, "r");
  renameSync(temporary, path);
  return { writer, reader };
}

/** The whole lines that a file got since the last read. */
class GrowingFile {
  private readonly decoder = new StringDecoder("utf8");
  private readonly fd: number;
  private rest = "";

  constructor(fd: number) {
    this.fd = fd;
  }

  lines(): string[] {
    const buffer = Buffer.alloc(READ_BYTES);
    for (;;) {
      const count = readSync(this.fd, buffer, 0, buffer.length, null);
      if (count === 0) break;
      this.rest += this.decoder.write(buffer.subarray(0, count));
    }
    const lines = this.rest.split("\n");
    this.rest = lines.pop() ?? "";
    return lines;
  }

  close(): void {
    closeSync(this.fd);
  }
}

interface Running {
  readonly child: ChildProcess;
  readonly done: Promise<void>;
}

class Service {
  private readonly checkout: string;
  private readonly options: ServiceOptions;
  private readonly kernel = kernelFolder();
  private readonly started = readInstallation(this.kernel);
  private code: CodeState = "same";
  private scheduler: Running | undefined;
  /** What the running scheduler writes to its error output. */
  private events: GrowingFile | undefined;
  private endedAt: number | null = null;
  private outcome: string | null = null;
  private pausedUntil: number | null = null;
  private refusals = 0;
  private seenByRun = "";
  private refusedRun: string | null = null;
  private told = NOTHING_TOLD;
  private copy: Running | undefined;
  private copyChild: ChildProcess | undefined;
  private copiedAt: number | null = null;
  private seenByCopy: string | null = null;
  private readonly refusedCopy = new Map<string, string | null>();
  private stopping = false;

  constructor(checkout: string, options: ServiceOptions) {
    this.checkout = checkout;
    this.options = options;
    const carried = parseCarried(process.env[CARRIED] ?? "", process.pid);
    if (carried !== null) this.takeOver(carried);
  }

  private takeOver(carried: Carried): void {
    this.endedAt = takenOverEnd(carried.outcome, carried.endedAt);
    this.outcome = carried.outcome;
    this.pausedUntil = carried.pausedUntil;
    this.refusals = carried.refusals;
    this.seenByRun = carried.seenByRun;
    this.refusedRun = carried.refusedRun;
    this.copiedAt = carried.copiedAt;
    this.seenByCopy = carried.seenByCopy;
    for (const [command, line] of carried.refusedCopy) this.refusedCopy.set(command, line);
    this.told = { waits: new Map(carried.waits), nothing: carried.nothing };
  }

  private handOver(): Carried {
    const { endedAt, outcome, pausedUntil, refusals, seenByRun, refusedRun, copiedAt, seenByCopy } = this;
    return {
      pid: process.pid,
      endedAt,
      outcome,
      pausedUntil,
      refusals,
      seenByRun,
      refusedRun,
      copiedAt,
      seenByCopy,
      refusedCopy: [...this.refusedCopy],
      waits: [...this.told.waits],
      nothing: this.told.nothing,
    };
  }

  async run(): Promise<Outcome> {
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.on(signal, () => {
        this.stopping = true;
      });
    }
    keepAwake();
    log(`service started, pid ${String(process.pid)}`);
    while (!this.stopping) {
      this.tellTurnWaits();
      const files = watchedFiles(this.checkout);
      const action = nextAction({
        now: Date.now(),
        scheduler: { running: this.scheduler !== undefined, endedAt: this.endedAt, outcome: this.outcome, pausedUntil: this.pausedUntil, refusals: this.refusals, changed: files.all !== this.seenByRun },
        copy: { running: this.copy !== undefined, startedAt: this.copiedAt, changed: files.state !== this.seenByCopy },
        code: this.code,
      });
      if (action.kind === "schedule") this.startScheduler();
      else if (action.kind === "import") this.startCopy(files.state);
      else if (action.kind === "install") {
        return this.end([{ code: "SERVICE_INSTALL_NEEDED", message: "the lockfile changed: install the dependencies, then start the service", line: 1 }]);
      } else if (action.kind === "restart") await this.restart();
      else await pause(TICK_MS);
    }
    return this.stop();
  }

  private end(problems: Outcome["problems"]): Outcome {
    log("service ended");
    return { values: {}, text: "", problems };
  }

  private async restart(): Promise<void> {
    log("service takes the new code");
    await new Promise((flushed) => process.stdout.write("", flushed));
    if (this.stopping) return;
    if (process.execve === undefined) throw new Error("this Node cannot replace itself");
    process.env[CARRIED] = JSON.stringify(this.handOver());
    process.umask(this.options.umask);
    process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], process.env);
  }

  /** The output goes to private files: the scheduler outlives a killed service without a broken pipe. */
  private startScheduler(): void {
    const folder = join(this.options.folder, "service");
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const out = privateFile(join(folder, "scheduler.out"));
    const err = privateFile(join(folder, "scheduler.err"));
    // Read through its own descriptor: another service on this folder can replace the path during the run.
    const result = out.reader;
    this.events = new GrowingFile(err.reader);
    const own = process.umask(this.options.umask);
    let child: ChildProcess;
    try {
      child = spawn(process.execPath, [join(this.kernel, "bin", "fx.js"), "schedule", "run", "--open-pr", "--json"], {
        cwd: this.checkout,
        env: schedulerEnv(process.env, [AWAKE, CARRIED]),
        stdio: ["ignore", out.writer, err.writer],
        detached: true,
      });
    } finally {
      process.umask(own);
      for (const file of [out.writer, err.writer]) closeSync(file);
    }
    log("scheduler started");
    const done = ended(child).then((exit) => {
      this.schedulerEnded(exit, result);
    });
    this.scheduler = { child, done };
  }

  private tellTurnWaits(): void {
    turnWaitLines(this.events?.lines() ?? []).forEach(log);
  }

  private schedulerEnded(exit: number | null, output: number): void {
    this.tellTurnWaits();
    this.events?.close();
    this.events = undefined;
    const text = readFileSync(output, "utf8");
    closeSync(output);
    const result = parseScheduleResult(text);
    this.scheduler = undefined;
    this.endedAt = Date.now();
    this.seenByRun = watchedFiles(this.checkout).all;
    this.outcome = result.outcome;
    this.pausedUntil = result.pausedUntil;
    this.refusals = isRefusal(result.outcome) ? this.refusals + 1 : 0;
    log(`scheduler ended: exit ${String(exit)}, ${result.outcome}`);
    const refusal = refusalLine("scheduler", this.refusedRun, isRefusal(result.outcome), result.codes);
    this.refusedRun = refusal.last;
    if (refusal.line !== null) log(refusal.line);
    const person = personLines(this.told, result);
    this.told = person.told;
    person.lines.forEach(log);
    const current = readInstallation(this.kernel);
    if (this.started !== undefined && current !== undefined) this.code = codeState(this.started, current);
  }

  private startCopy(state: string): void {
    this.copiedAt = Date.now();
    this.seenByCopy = state;
    const done = this.copyOnce().then(() => {
      this.copy = undefined;
    });
    if (this.copyChild !== undefined) this.copy = { child: this.copyChild, done };
  }

  private async copyOnce(): Promise<void> {
    for (const command of ["import", "live"]) {
      if (this.stopping) return;
      const child = spawn(process.execPath, [MAIN, command, "--data", this.options.folder, "--json"], { stdio: ["ignore", "pipe", "ignore"] });
      this.copyChild = child;
      if (this.copy !== undefined) this.copy = { ...this.copy, child };
      let text = "";
      child.stdout.on("data", (chunk: Buffer) => {
        text += chunk.toString();
      });
      log(`${command} started`);
      const exit = await ended(child);
      log(`${command} ended: exit ${String(exit)}`);
      const codes = parseProblemCodes(text);
      const refusal = refusalLine(command, this.refusedCopy.get(command) ?? null, exit !== 0 && child.signalCode === null, codes ?? []);
      this.refusedCopy.set(command, refusal.last);
      if (refusal.line !== null) log(refusal.line);
    }
  }

  private async stop(): Promise<Outcome> {
    // An import is one transaction: ending it leaves the copy whole.
    this.copy?.child.kill("SIGTERM");
    const { scheduler } = this;
    if (scheduler === undefined) return this.end([]);
    scheduler.child.kill("SIGTERM");
    const limit = new AbortController();
    const late = await Promise.race([
      scheduler.done.then(() => false),
      pause(STOP_MS, true, { signal: limit.signal }),
    ]);
    limit.abort();
    if (!late) return this.end([]);
    scheduler.child.unref();
    return this.end([{ code: "SERVICE_CHILD_RUNNING", message: `the scheduler still runs, pid ${String(scheduler.child.pid)}`, line: 1 }]);
  }
}

/** `core service <checkout>`: keeps the scheduler and the copy going until a signal. */
export async function runService({ folder, home, args, umask }: ServiceOptions & { readonly home: string }): Promise<Outcome> {
  // Without a listener, a write to a closed pipe ends the process: the service outlives the readers of its output.
  for (const output of [process.stdout, process.stderr]) output.on("error", () => undefined);
  const checkout = resolve(args[0] ?? "");
  const agentRun = process.env["FX_AGENT_RUN"] !== undefined;
  const list = readList(folder);
  if (!agentRun && "problems" in list) return { values: {}, text: "", problems: list.problems };
  const problems = startProblems({ agentRun, checkout, listed: "paths" in list ? list.paths : [] });
  if (problems.length > 0) return { values: {}, text: "", problems };
  const unsafe = dataPathProblems(readDataPath(folder, home), process.versions["sqlite"] ?? "0");
  if (unsafe.length > 0) return { values: {}, text: "", problems: unsafe };
  return new Service(checkout, { folder, args, umask }).run();
}
