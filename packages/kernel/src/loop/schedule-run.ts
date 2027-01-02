import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { nodeFs } from "../cli/node-fs.ts";
import { processFacts } from "../engine/live-files.ts";
import { checkCostCaps } from "../measure/caps.ts";
import { GATES_FILE, parseJsonLines } from "../state/records.ts";
import { RUNS_FILE, readRunRecords } from "../state/runs.ts";
import { askScreenQuestion } from "../state/screen-question.ts";
import { appendStep, readSteps, STEPS_FILE } from "../state/steps.ts";
import { readCostCaps, readLoopConfig } from "../story/config.ts";
import { pausedUntil } from "../story/run.ts";
import { SCHEDULE_STAGES, type ScheduleStage, type Standing, type Unit } from "../story/schedule.ts";
import type { ScheduleProblem } from "../story/schedule-format.ts";
import { LEASE_RENEW_MS } from "../story/schedule-lease.ts";
import { earliestPause, endedLines, latestAt, latestOfRequests, startedLine, turnWaitLine } from "../story/schedule-lines.ts";
import { planTick, type RunningCommand, type SchedulePlan } from "../story/schedule-plan.ts";
import {
  capTargets,
  classifyEnd,
  clockJumped,
  deferral,
  madeProgress,
  maxStartsVerdict,
  recoverChildren,
  spawnRequest,
  stagePassed,
  stopStep,
  type Child,
  type ChildEntry,
  type ChildExit,
  type EndedUnit,
  type LatestRecord,
  type Ports,
  type ResultProblem,
  type RunOptions,
  type ScheduleResult,
  type StartedUnit,
  type UnitEnd,
} from "../story/schedule-stop.ts";
import { latestPause, requestHold } from "../story/schedule-world.ts";
import type { StepRecord } from "../story/steps.ts";
import { requestStories } from "./amend.ts";
import { createOutput, listCommands, livingHolders, readChildren, removeOutput, sweepOutput, writeChildren, type ChildOutput, type PersonCommand } from "./schedule-children.ts";
import { acquireLease, clearStop, releaseLease, renewLease, stopRequested, type HeldLease, type LockProblem } from "./schedule-lock.ts";
import { processAlive, tailOf } from "./schedule-ports.ts";
import { readStanding, type World } from "./schedule-state.ts";
import { readTickInput, type TickInput } from "./schedule-tick.ts";
import { behindMain, fetchMain, hasOrigin, headOf, kernelFolder, moveMain, newKernelSince } from "./schedule-main.ts";
import { lookAtState, type StateLook } from "./seen-lines.ts";
import { restoreSync, syncFolder } from "./sync-save.ts";

const WAKE_MS = 1000;
const READ_MS = 30_000;
const FETCH_EVERY_MS = 60_000;
const PROJECT = ".factory/project.yaml";
const QUESTIONS = ".factory/state/questions.jsonl";

interface Live {
  readonly unit: Unit;
  readonly before: Standing;
  entry: ChildEntry | undefined;
  readonly output: ChildOutput;
  readonly startedAt: number;
  /** When the clock was last seen to jump while this child ran. */
  jumpedAt?: number;
  done: Promise<void>;
  result: ChildExit | undefined;
  /** A stop signal has gone to the group of this child. */
  signalled: boolean;
  /** The last line printed of its wait for the turn of the machine. */
  turnWait?: string;
}

type Started = "started" | "skipped" | "stop";

function lockProblem(problem: LockProblem): ResultProblem {
  return { code: problem.code, message: problem.message, path: problem.path };
}

function scheduleProblem(problem: ScheduleProblem): ResultProblem {
  return { code: problem.code, message: problem.message, path: problem.path, line: problem.line };
}

function failedChild(error: unknown): Child {
  const message = error instanceof Error ? error.message : String(error);
  return { pid: undefined, wait: () => Promise.resolve({ exit: null, signal: null, stdout: "", stderr: "", error: message }) };
}

function isStage(value: string | undefined): value is ScheduleStage {
  return (SCHEDULE_STAGES as readonly string[]).includes(value ?? "");
}

/** The kernel folder in this checkout and the commit its code was loaded from. */
interface LoadedKernel {
  readonly folder: string;
  readonly head: string;
}

/** Undefined when the running kernel is outside the checkout. */
async function loadedKernel(root: string): Promise<LoadedKernel | undefined> {
  const folder = await kernelFolder(root);
  return folder === undefined ? undefined : { folder, head: await headOf(root) };
}

class Scheduler {
  private live: Live[] = [];
  private listed: ChildEntry[] = [];
  private readonly started: StartedUnit[] = [];
  private readonly ended: EndedUnit[] = [];
  private plan: SchedulePlan | null = null;
  private pausedUntil: string | null = null;
  private signalCount = 0;
  private stopMarker = false;
  private lost: ResultProblem | undefined;
  private termAt: number | undefined;
  private killAt: number | undefined;
  private halt: ResultProblem[] | undefined;
  private needRead = true;
  private hasTicked = false;
  private lastRead = 0;
  private lastRenew: number;
  private lastTurn: number | undefined;
  private outputs = 0;
  private readonly deferred = new Map<string, number>();
  /** The deferred requests the last plan was told of: none of them starts from it. */
  private plannedDeferred: ReadonlySet<string> = new Set();
  private readonly ownEnded = new Map<string, string>();
  private readonly waitedFor = new Set<number>();
  private personWait: PersonCommand | undefined;
  private printedPause: string | undefined;
  private wakeAt: number | undefined;
  private level: string | undefined;
  /** `--accept-state`, until the state was accepted once. */
  private accepting: boolean;
  private readonly namedTorn = new Set<string>();
  private mainBranch = "";
  private origin = false;
  private fetching: { readonly done: Promise<void>; readonly abort: AbortController } | undefined;
  private lastFetch = 0;
  private fetchFailure: string | undefined;
  /** The checkout lacks commits of the fetched main branch: nothing starts until it has moved. */
  private behind = false;

  private readonly root: string;
  private readonly options: RunOptions;
  private readonly ports: Ports;
  private readonly print: (line: string) => void;
  private readonly lease: HeldLease;
  private readonly loaded: LoadedKernel | undefined;

  constructor(root: string, options: RunOptions, ports: Ports, print: (line: string) => void, lease: HeldLease, loaded: LoadedKernel | undefined) {
    this.root = root;
    this.options = options;
    this.ports = ports;
    this.print = print;
    this.lease = lease;
    this.loaded = loaded;
    this.lastRenew = ports.now();
    this.accepting = options.acceptState === true;
  }

  async run(): Promise<ScheduleResult> {
    const unsubscribe = this.ports.signals(() => {
      this.signalCount += 1;
    });
    const onExit = (): void => {
      this.killAll();
    };
    process.on("exit", onExit);
    try {
      const early = (await this.settleSync()) ?? (await this.recover()) ?? (await this.firstFetch());
      if (early !== undefined) return early;
      for (;;) {
        const done = await this.cycle();
        if (done !== undefined) return done;
      }
    } catch (error) {
      this.killAll();
      await releaseLease(this.root, this.lease, this.ports.hooks).catch(() => undefined);
      throw error;
    } finally {
      await this.endFetch();
      unsubscribe();
      process.off("exit", onExit);
    }
  }

  private now(): number {
    return this.ports.now();
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private killAll(): void {
    this.fetching?.abort.abort();
    for (const item of this.live) {
      if (item.entry === undefined) continue;
      try {
        this.ports.killGroup(item.entry.pid, "SIGTERM");
      } catch {
        // best effort: the process is ending
      }
    }
  }

  private isAlive(pid: number): boolean {
    return (this.ports.hooks.isAlive ?? processAlive)(pid);
  }

  private readonly facts = (): ReturnType<typeof processFacts> => (this.ports.hooks.facts ?? processFacts)();

  private commands(): ReturnType<typeof listCommands> {
    return listCommands(this.root, this.uid(), (pid) => this.isAlive(pid), this.facts);
  }

  private uid(): number {
    return this.ports.hooks.uid?.() ?? process.getuid?.() ?? 0;
  }

  private async finish(outcome: ScheduleResult["outcome"], extra: readonly ResultProblem[], clear: boolean): Promise<ScheduleResult> {
    const problems = [...extra];
    problems.push(...(await releaseLease(this.root, this.lease, this.ports.hooks)).map(lockProblem));
    if (clear) problems.push(...(await clearStop(this.root, this.ports.hooks)).map(lockProblem));
    return { outcome, started: this.started, ended: this.ended, pausedUntil: this.pausedUntil, problems, plan: this.plan };
  }

  /** Puts back what a dead sync saved; false while a sync runs. */
  private async restoreDeadSync(): Promise<boolean> {
    const { state } = await syncFolder(this.root);
    if (state === "dead") await restoreSync(this.root);
    return state !== "running";
  }

  private async newKernel(): Promise<boolean> {
    return this.loaded !== undefined && (await newKernelSince(this.root, this.loaded.head, this.loaded.folder));
  }

  /** Before any record is read: waits for a sync that runs, and puts back what a dead one saved. */
  private async settleSync(): Promise<ScheduleResult | undefined> {
    for (;;) {
      if (await this.restoreDeadSync()) return (await this.newKernel()) ? this.finish("updated", [], false) : undefined;
      await this.keepLease();
      if (await this.stopping()) return this.finishStop([]);
      await this.ports.sleep(WAKE_MS);
    }
  }

  private startFetch(): Promise<void> {
    const abort = new AbortController();
    this.lastFetch = this.now();
    const done = fetchMain(this.root, this.mainBranch, abort.signal)
      .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
      .then((failure) => {
        this.fetching = undefined;
        if (abort.signal.aborted) return;
        if (failure !== undefined && this.fetchFailure === undefined && this.hasTicked) this.print(`warning: SYNC_FETCH_FAILED git fetch origin failed: ${failure}`);
        this.fetchFailure = failure;
      });
    this.fetching = { done, abort };
    return done;
  }

  private async endFetch(): Promise<void> {
    const running = this.fetching;
    running?.abort.abort();
    await running?.done;
  }

  /** The fetch of the start, waited for with real time: the lease is kept and a stop is obeyed. */
  private async firstFetch(): Promise<ScheduleResult | undefined> {
    this.mainBranch = readLoopConfig((await nodeFs.readText(join(this.root, PROJECT))) ?? "").mainBranch;
    this.origin = await hasOrigin(this.root);
    if (!this.origin) {
      this.print(`no remote origin: ${this.mainBranch} is not updated`);
      return undefined;
    }
    const fetched = this.startFetch();
    while (this.fetching !== undefined) {
      const timer = new AbortController();
      const second = sleep(WAKE_MS, undefined, { signal: timer.signal }).catch(() => undefined);
      await Promise.race([fetched, second]);
      timer.abort();
      await this.keepLease();
      if (await this.stopping()) return this.finishStop([]);
    }
    if (this.fetchFailure === undefined) return undefined;
    return this.finish("refused", [{ code: "SYNC_FETCH_FAILED", message: `git fetch origin failed: ${this.fetchFailure}` }], false);
  }

  /** At a tick: moves a checkout that is behind when nothing else runs, and fetches again when a minute has passed. */
  private async keepMain(quiet: boolean): Promise<ScheduleResult | undefined> {
    this.behind = this.origin && (await behindMain(this.root, this.mainBranch));
    if (this.behind && quiet) {
      const problems = await moveMain(this.root, this.mainBranch);
      if (problems.length > 0) return this.finish("refused", problems, false);
      this.behind = false;
    }
    // The move, or a sync of a person, may have brought new code: nothing starts on it.
    if (await this.newKernel()) {
      if (quiet) return this.finish("updated", [], false);
      this.behind = true;
    }
    if (!this.origin) return undefined;
    if (this.fetching === undefined && this.now() - this.lastFetch >= FETCH_EVERY_MS) void this.startFetch();
    return undefined;
  }

  /** Looks for records that disappeared; only to be called when no child and no command of a person runs. */
  private async lookAtRecords(): Promise<StateLook> {
    const look = await lookAtState(this.root, this.uid());
    if (!this.accepting) return look;
    this.accepting = false;
    look.remember();
    const gone = look.missing;
    const given = gone === undefined ? "what was remembered cannot be read" : `${String(gone)} ${gone === 1 ? "line" : "lines"} given up`;
    this.print(`accepted the state of the record files: ${given}`);
    return { ...look, problems: [] };
  }

  private nameTorn(torn: readonly string[]): void {
    for (const line of torn) {
      if (this.namedTorn.has(line)) continue;
      this.namedTorn.add(line);
      this.print(line);
    }
  }

  private async levelOf(): Promise<string> {
    this.level ??= readLoopConfig((await nodeFs.readText(join(this.root, PROJECT))) ?? "").level;
    return this.level;
  }

  private async append(record: Omit<StepRecord, "at" | "level">): Promise<string> {
    const at = this.iso();
    await appendStep(this.root, { at, level: await this.levelOf(), ...record });
    return at;
  }

  private saveChildren(): void {
    writeChildren(this.root, this.lease.token, this.listed);
  }

  /** The children of an earlier scheduler: refuse while one runs (or wait for it with --wait), record the ends nobody saw. */
  private async recover(): Promise<ScheduleResult | undefined> {
    const read = await readChildren(this.root, this.uid());
    if ("problem" in read) return this.finish("refused", [read.problem], false);
    for (;;) {
      const living = await livingHolders(read.children, (pid) => this.ports.childAlive(pid), this.facts, (pid) => this.isAlive(pid));
      const alive = living.map((child) => child.pid);
      const recovery = recoverChildren({ children: read.children, alive, latest: await this.latestRecords() });
      if (recovery.running.length === 0) {
        const unsafe = await sweepOutput(this.root, this.uid());
        if (unsafe !== undefined) return this.finish("refused", [unsafe], false);
        // Before the ends nobody saw are written: a refused run changes no record.
        const commands = await this.commands();
        if (commands.problems.length === 0 && commands.persons.length === 0) {
          const { problems } = await this.lookAtRecords();
          if (problems.length > 0) return this.finish("refused", problems, false);
        }
        for (const end of recovery.ends) await this.recordLost(end);
        this.saveChildren();
        return undefined;
      }
      if (!this.options.wait) return this.finish("refused", recovery.problems, false);
      await this.keepLease();
      if (await this.stopping()) return this.finishStop([]);
      await this.ports.sleep(WAKE_MS);
    }
  }

  private async latestRecords(): Promise<LatestRecord[]> {
    const latest: LatestRecord[] = [];
    for (const record of latestOfRequests(await readSteps(this.root)).values()) {
      if (isStage(record.stage) && record.command !== undefined) {
        latest.push({ request: record.target, step: record.step, stage: record.stage, command: record.command });
      }
    }
    return latest;
  }

  /** An end this scheduler did not see: no exit, `lost`, with `STAGE_PASSED` when the records show that the child finished. */
  private async recordLost(end: UnitEnd): Promise<void> {
    const passed = stagePassed(end.stage, (await readStanding(this.root, end.request)).standing?.current);
    const codes = passed ? { codes: ["STAGE_PASSED"] } : {};
    const at = await this.append({ target: end.request, step: "schedule_ended", stage: end.stage, command: end.command, exit: null, reason: "lost", ...codes });
    this.ownEnded.set(end.request, at);
    this.report({ request: end.request, stage: end.stage, exit: null, reason: "lost", ...codes, ...(await this.blocksAsLost(end.request, end.stage)) });
  }

  private async blocksAsLost(request: string, stage: ScheduleStage): Promise<{ blocks?: true }> {
    return requestHold(await readSteps(this.root), request).blocked === `${stage} lost` ? { blocks: true } : {};
  }

  private report(ended: EndedUnit): void {
    this.ended.push(ended);
    for (const line of endedLines(ended)) this.print(line);
  }

  private async keepLease(): Promise<void> {
    if (this.lost !== undefined || this.now() - this.lastRenew < LEASE_RENEW_MS) return;
    await this.renew();
  }

  private async renew(): Promise<void> {
    this.lastRenew = this.now();
    const [first] = await renewLease(this.root, this.lease, this.ports.hooks);
    if (first !== undefined) this.lost = lockProblem(first);
  }

  private async stopping(): Promise<boolean> {
    if (this.lost !== undefined || this.signalCount > 0) return true;
    if (!this.stopMarker && (await stopRequested(this.root))) this.stopMarker = true;
    return this.stopMarker;
  }

  private async cycle(): Promise<ScheduleResult | undefined> {
    await this.keepLease();
    this.watchClock();
    await this.settle();
    this.tellTurnWaits();
    if (await this.stopping()) return this.stopCycle();
    if (this.halt !== undefined) {
      if (this.live.length === 0) return this.finish("refused", this.halt, false);
      await this.waitStep();
      return undefined;
    }
    await this.watchPersons();
    if (this.tickDue()) {
      const result = await this.tick();
      if (result !== undefined) return result;
      if (this.changed()) return undefined;
    }
    if (this.live.length === 0 && !this.awaitsDeferred() && this.personWait === undefined && !this.needRead) {
      if (this.pausedUntil !== null && this.printedPause !== this.pausedUntil) {
        this.printedPause = this.pausedUntil;
        this.print(`paused until ${this.pausedUntil}`);
      }
      if (this.pausedUntil === null || !this.options.wait) return this.finishIdle();
      this.wakeAt = Date.parse(this.pausedUntil);
    }
    await this.waitStep();
    return undefined;
  }

  /** Whether the plan starts a unit once its deferral is over; a deferred unit that something else holds keeps no run open. */
  private awaitsDeferred(): boolean {
    return this.plan?.start.some((unit) => this.deferred.has(unit.request)) === true;
  }

  /** A deferral lasts until its time, also while the load or the ceiling holds its unit back: its line is printed once. */
  private forgetOver(plan: SchedulePlan): void {
    for (const [request, until] of [...this.deferred]) {
      if (until <= this.now() && !plan.start.some((unit) => unit.request === request)) this.deferred.delete(request);
    }
  }

  /** No run ends `idle` while the checkout is behind: another tick moves it first. */
  private async finishIdle(): Promise<ScheduleResult | undefined> {
    if (this.origin && (await behindMain(this.root, this.mainBranch))) {
      this.needRead = true;
      return undefined;
    }
    return this.finish("idle", [], false);
  }

  private watchClock(): void {
    const now = this.now();
    for (const item of this.live) {
      if (this.lastTurn !== undefined && clockJumped(this.lastTurn, item.startedAt, now)) item.jumpedAt = now;
    }
    this.lastTurn = now;
  }

  /** Whether the tick left something to act on at once: a new read, a problem, a lost lease or a stop. */
  private changed(): boolean {
    return this.needRead || this.halt !== undefined || this.lost !== undefined || this.signalCount > 0 || this.stopMarker;
  }

  private tickDue(): boolean {
    const now = this.now();
    if (this.needRead) return true;
    if (this.live.length > 0 && now - this.lastRead >= READ_MS) return true;
    if ([...this.deferred.values()].some((until) => until <= now)) return true;
    return this.wakeAt !== undefined && now >= this.wakeAt;
  }

  /** Waits for the first child to end or for at most a second (less when a deferral or a pause ends sooner). */
  private async waitStep(): Promise<void> {
    const deadlines = [...this.deferred.values(), ...(this.wakeAt === undefined ? [] : [this.wakeAt])];
    const next = deadlines.length === 0 ? WAKE_MS : Math.min(...deadlines) - this.now();
    const ms = Math.max(1, Math.min(WAKE_MS, Math.ceil(next)));
    const running = this.live.filter((item) => item.result === undefined).map((item) => item.done);
    await Promise.race([this.ports.sleep(ms), ...running]);
  }

  private async watchPersons(): Promise<void> {
    if (this.personWait === undefined) return;
    const read = await this.commands();
    if (read.problems.length > 0) {
      this.halt = read.problems;
      return;
    }
    if (read.persons.length === 0) {
      this.personWait = undefined;
      this.needRead = true;
    }
  }

  /** One tick: reads the world, plans, starts what the plan says. */
  private async tick(): Promise<ScheduleResult | undefined> {
    // Listed before the sync folder is looked at: a sync that is gone from the list has left its folder if it was killed.
    const commands = await this.commands();
    if (!(await this.restoreDeadSync())) {
      this.noteWaits(commands.persons);
      this.needRead = true;
      await this.waitStep();
      return undefined;
    }
    const first = !this.hasTicked;
    this.hasTicked = true;
    this.needRead = false;
    this.wakeAt = undefined;
    this.lastRead = this.now();
    const quiet = this.live.length === 0 && commands.problems.length === 0 && commands.persons.length === 0;
    const look = quiet ? await this.lookAtRecords() : undefined;
    if (look !== undefined && look.problems.length > 0) return this.finish("refused", look.problems, false);
    this.nameTorn(look?.torn ?? []);
    const ended = await this.keepMain(quiet);
    if (ended !== undefined) return ended;
    const input = await readTickInput(this.root, () => this.iso());
    const problems = [...commands.problems, ...input.problems.map(scheduleProblem)];
    if (problems.length === 0) problems.push(...(await this.askScreens(input.world)));
    if (problems.length > 0) {
      if (first || this.live.length === 0) return this.finish("refused", problems, false);
      this.halt = problems;
      return undefined;
    }
    // A state that does not read whole is not a base.
    look?.remember();
    this.noteWaits(commands.persons);
    const running = [
      ...this.live.map((item) => ({ request: item.unit.request, stage: item.unit.stage, exclusive: item.unit.exclusive })),
      ...commands.persons.map((person) => ({ request: null, exclusive: true, label: `pid ${String(person.pid)}` })),
    ];
    const plan = await this.planOf(input, running);
    this.plan = plan;
    this.pausedUntil = earliestPause(plan);
    this.forgetOver(plan);
    await this.startUnits(plan, input.world);
    if (this.started.length >= this.options.maxStarts && this.live.length === 0 && this.halt === undefined && this.lost === undefined) {
      const verdict = maxStartsVerdict({ maxStarts: this.options.maxStarts, started: this.started.length, left: plan.start.length });
      if (verdict?.outcome === "idle") return this.finishIdle();
      if (verdict?.outcome === "max-starts") return this.finish("max-starts", [verdict.problem], false);
    }
    return undefined;
  }

  /** The plan of a tick, with the facts of the machine as the ports give them now. */
  private async planOf(input: TickInput, running: readonly RunningCommand[]): Promise<SchedulePlan> {
    const { world, backlog, ceiling, lastStart } = input;
    const machine = await this.ports.machine?.();
    const now = this.now();
    this.plannedDeferred = new Set([...this.deferred].filter(([, until]) => until > now).map(([request]) => request));
    return planTick({ requests: world.requests, backlog, ceiling, running, now: this.iso(), openPr: this.options.openPr, machine, lastStart, deferred: this.plannedDeferred });
  }

  private noteWaits(persons: readonly PersonCommand[]): void {
    this.personWait = persons[0];
    for (const person of persons) {
      if (this.waitedFor.has(person.pid)) continue;
      this.waitedFor.add(person.pid);
      this.print(`waiting for pid ${String(person.pid)} (${person.command})`);
    }
  }

  /** Asks about each bug in doubt. A question that cannot be written is a problem, not an error: an error would kill the running units. */
  private async askScreens(world: World): Promise<ResultProblem[]> {
    for (const { request, ignored, standing } of world.requests) {
      if (ignored || standing.wait?.kind !== "human" || standing.wait.what !== "screen answer") continue;
      try {
        await askScreenQuestion(this.root, request);
      } catch (error) {
        const message = `the screen question of ${request} cannot be written: ${error instanceof Error ? error.message : String(error)}`;
        return [{ code: "SCHEDULE_QUESTION", message, path: QUESTIONS, line: 1 }];
      }
    }
    return [];
  }

  private async startUnits(plan: SchedulePlan, world: World): Promise<void> {
    if (this.behind) return;
    for (const unit of plan.start) {
      if (this.started.length >= this.options.maxStarts) return;
      if (await this.stopping()) return;
      if ((await this.startOne(unit, plan, world)) === "stop") return;
    }
  }

  private async startOne(unit: Unit, plan: SchedulePlan, world: World): Promise<Started> {
    const now = this.now();
    if (this.plannedDeferred.has(unit.request) || (this.deferred.get(unit.request) ?? 0) > now) return "skipped";
    const wait = deferral({
      request: unit.request,
      lastRecordAt: await this.lastRecordAt(unit.request),
      ownEndedAt: this.ownEnded.get(unit.request),
      now,
    });
    if (wait !== undefined) {
      this.deferred.set(unit.request, now + wait.waitMs);
      this.print(wait.line);
      // The plan counted this unit as going on: plan again without its load.
      this.needRead = true;
      return "skipped";
    }
    await this.renew();
    if (this.lost !== undefined) return "stop";
    const commands = await this.commands();
    if (commands.problems.length > 0) {
      this.halt = commands.problems;
      return "stop";
    }
    // a sync that was killed since the tick read the records left them without its saved lines
    if (commands.persons.length > 0 || (await syncFolder(this.root)).state !== "none") {
      this.needRead = true;
      return "stop";
    }
    const before = world.requests.find((item) => item.request === unit.request)?.standing;
    if (before === undefined) return "skipped";
    this.outputs += 1;
    const output = await createOutput(this.root, this.uid(), this.outputs);
    if ("problem" in output) {
      this.halt = [output.problem];
      return "stop";
    }
    this.deferred.delete(unit.request);
    const deviations = plan.deviations.filter((item) => item.ahead === unit.request).map(({ request, reason }) => ({ request, reason }));
    await this.append({
      target: unit.request,
      step: "scheduled",
      stage: unit.stage,
      command: [...unit.argv],
      ...(deviations.length > 0 ? { deviations } : {}),
    });
    const given = spawnRequest({ unit, root: this.root, env: process.env, token: this.lease.token });
    let child: Child;
    try {
      child = this.ports.spawn({ argv: given.argv, env: given.env, cwd: given.cwd, output: output.fds });
    } catch (error) {
      child = failedChild(error);
    }
    const entry: ChildEntry | undefined =
      child.pid === undefined ? undefined : { request: unit.request, stage: unit.stage, argv: [...unit.argv], pid: child.pid, startedAt: this.iso(), output: output.paths };
    const item: Live = { unit, before, entry, output, startedAt: this.now(), result: undefined, signalled: false, done: Promise.resolve() };
    item.done = child.wait().then(
      (result) => {
        item.result = result;
      },
      (error: unknown) => {
        item.result = { exit: null, signal: null, stdout: "", stderr: "", error: error instanceof Error ? error.message : String(error) };
      },
    );
    this.live.push(item);
    if (entry !== undefined) {
      this.listed.push(entry);
      this.saveChildren();
      await this.noteStart(item, entry);
    }
    const startedUnit = { request: unit.request, stage: unit.stage, command: [...unit.argv] };
    this.started.push(startedUnit);
    this.print(startedLine(startedUnit));
    return "started";
  }

  /** Writes the child's start time beside its pid, when the table can be read. */
  private async noteStart(item: Live, entry: ChildEntry): Promise<void> {
    const { start } = (await this.facts())(entry.pid);
    if (start === null) return;
    const noted = { ...entry, start };
    item.entry = noted;
    this.listed = this.listed.map((listed) => (listed === entry ? noted : listed));
    this.saveChildren();
  }

  /** The latest `at` of the gate, step and run records of a request (S-5's deferral reads it). */
  private async lastRecordAt(request: string): Promise<string | undefined> {
    const records: { target: string; at: string }[] = [];
    for (const path of [GATES_FILE, STEPS_FILE, RUNS_FILE]) {
      for (const record of parseJsonLines<{ target?: unknown; at?: unknown }>((await nodeFs.readText(join(this.root, path))) ?? "")) {
        if (typeof record.target === "string" && typeof record.at === "string") records.push({ target: record.target, at: record.at });
      }
    }
    return latestAt(records, request);
  }

  /** Classifies and records every child that ended, before the next plan. */
  private async settle(): Promise<void> {
    for (const item of this.live.filter((candidate) => candidate.result !== undefined)) await this.endUnit(item, false);
  }

  /** Prints who holds the turn of the machine that a running child waits for, once for each holder (REQ-086/S-1). */
  private tellTurnWaits(): void {
    for (const item of this.live) {
      if (item.result !== undefined) continue;
      const line = turnWaitLine(item.unit, tailOf(item.output.fds.stderr), item.turnWait);
      if (line === undefined) continue;
      item.turnWait = line;
      this.print(line);
    }
  }

  private async endUnit(item: Live, keep: boolean): Promise<void> {
    const result = item.result;
    if (result === undefined) return;
    const { unit } = item;
    const ordinary = result.exit !== 0 && !item.signalled;
    const progress = result.exit === 0 && !item.signalled ? await this.progressOf(item) : false;
    const paused = ordinary ? await this.pausedOf(unit.request) : null;
    const capReached = ordinary && paused === null ? await this.capReached(unit.request) : false;
    const end = classifyEnd({ exit: result.exit, progress, pausedUntil: paused, capReached, stopped: item.signalled, sinceJumpMs: item.jumpedAt === undefined ? undefined : this.now() - item.jumpedAt });
    const at = await this.append({
      target: unit.request,
      step: "schedule_ended",
      stage: unit.stage,
      command: [...unit.argv],
      exit: result.exit,
      reason: end.reason,
      ...(end.codes === undefined ? {} : { codes: end.codes }),
    });
    this.ownEnded.set(unit.request, at);
    const asLost = end.reason === "lost" ? await this.blocksAsLost(unit.request, unit.stage) : {};
    const showOutput = end.reason === "failed" || end.reason === "no-progress" || asLost.blocks === true;
    const stderr = result.stderr === "" && result.error !== undefined ? result.error : result.stderr;
    const ended: EndedUnit = {
      request: unit.request,
      stage: unit.stage,
      exit: result.exit,
      reason: end.reason,
      ...(end.codes === undefined ? {} : { codes: end.codes }),
      ...(showOutput ? { output: { stdout: result.stdout, stderr } } : {}),
      ...asLost,
    };
    this.live = this.live.filter((candidate) => candidate !== item);
    if (!keep) {
      this.listed = this.listed.filter((entry) => entry !== item.entry);
      if (item.entry !== undefined) this.saveChildren();
      await removeOutput(this.root, item.output);
    }
    this.needRead = true;
    this.report(ended);
  }

  private async progressOf(item: Live): Promise<boolean> {
    const after = (await readStanding(this.root, item.unit.request)).standing;
    return after !== undefined && madeProgress(item.before, after);
  }

  private async pausedOf(request: string): Promise<string | null> {
    const steps = await readSteps(this.root);
    const now = this.iso();
    const targets = [request, ...(await requestStories(this.root, request)).map((story) => `${request}/${story.id}`)];
    return latestPause(targets.flatMap((target) => pausedUntil(steps, target, now) ?? []), now) ?? null;
  }

  private async capReached(request: string): Promise<boolean> {
    const caps = readCostCaps((await nodeFs.readText(join(this.root, PROJECT))) ?? "");
    const steps = await readSteps(this.root);
    const runs = await readRunRecords(this.root);
    const stories = (await requestStories(this.root, request)).map((story) => ({
      id: story.id,
      landed: steps.some((record) => record.step === "landed" && record.target === `${request}/${story.id}`),
    }));
    return capTargets(request, stories).some((target) => checkCostCaps(runs, target, caps, steps).reached !== null);
  }

  private signalAll(signal: string): void {
    for (const item of this.live) {
      if (item.result !== undefined) continue;
      item.signalled = true;
      if (item.entry === undefined) continue;
      try {
        this.ports.killGroup(item.entry.pid, signal);
      } catch {
        // the group may be gone; the end is seen through the child
      }
    }
  }

  private async stopCycle(): Promise<ScheduleResult | undefined> {
    const answer = stopStep({
      marker: this.stopMarker || this.lost !== undefined,
      signals: this.signalCount,
      termAt: this.termAt,
      killAt: this.killAt,
      running: this.live.length,
      now: this.now(),
    });
    if (answer === "done") return this.finishStop([]);
    if (answer === "give-up") return this.giveUp();
    if (answer === "term") {
      this.termAt = this.now();
      this.signalAll("SIGTERM");
    } else if (answer === "kill") {
      this.killAt = this.now();
      this.signalAll("SIGKILL");
    }
    await this.waitStep();
    return undefined;
  }

  /** The children that did not end after SIGKILL: recorded `stopped`, kept in `children.json`, reported. */
  private async giveUp(): Promise<ScheduleResult> {
    const problems: ResultProblem[] = [];
    for (const item of [...this.live]) {
      item.result = { exit: null, signal: null, stdout: "", stderr: "" };
      item.signalled = true;
      await this.endUnit(item, true);
      problems.push({
        code: "SCHEDULE_CHILD_RUNNING",
        message: `a child of this scheduler did not end: ${item.unit.request} ${item.unit.stage} (pid ${String(item.entry?.pid ?? "-")})`,
      });
    }
    return this.finishStop(problems);
  }

  private finishStop(extra: readonly ResultProblem[]): Promise<ScheduleResult> {
    if (this.lost !== undefined) return this.finish("lost", [this.lost, ...extra], false);
    return this.finish("stopped", extra, true);
  }
}

/** `fx schedule run`: takes the lease and starts, one tick after another, what the plan says, until nothing can start (REQ-033/S-9). */
export async function runSchedule(root: string, options: RunOptions, ports: Ports, print: (line: string) => void): Promise<ScheduleResult> {
  // Read before the lease: a sync that another command runs may move HEAD at any time after.
  const loaded = await loadedKernel(root);
  const acquired = await acquireLease(root, ports.hooks);
  if (!acquired.ok) {
    return { outcome: "refused", started: [], ended: [], pausedUntil: null, problems: acquired.problems.map(lockProblem), plan: null };
  }
  return new Scheduler(root, options, ports, print, acquired.lease, loaded).run();
}
