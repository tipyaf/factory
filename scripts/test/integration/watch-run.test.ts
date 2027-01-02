import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// needs-macos (its macOS part): it reads the processes with ps, which differs on macOS
const WATCHER = join(import.meta.dirname, "../../watch-run.ts");
const VITEST = join(import.meta.dirname, "../../../node_modules/vitest/vitest.mjs");
const REPORTER = join(import.meta.dirname, "../../watch-reporter.ts");
const fixture = (name: string): string => join(import.meta.dirname, "../fixtures/watch", name);

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "fx-watch-test-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/** fixtures/watch/run.cjs: it works until the file `release` is there, and ends with 7; after 30 s it gives up. */
const fakeRun = (work: "wait" | "spin" | "print" | "bursts" | "progress", ...gone: string[]): string[] => [process.execPath, fixture("run.cjs"), work, join(folder, "release"), ...gone];

/** No report comes unless a test asks for one: a slow computer does not add one to a record. */
const NO_REPORTS = ["--still-looks", "1000000", "--busy-looks", "1000000"];

interface Watch {
  readonly child: ChildProcess;
  readonly pid: Promise<number>;
  readonly said: (text: string) => Promise<void>;
  readonly exit: Promise<number>;
  readonly record: () => Promise<Record<string, unknown>[]>;
  readonly err: () => string;
}

function watch(flags: readonly string[], command: readonly string[], record = join(folder, "record.jsonl"), nodeFlags: readonly string[] = [], env = process.env): Watch {
  const child = spawn(process.execPath, [...nodeFlags, WATCHER, "--record", record, "--interval-s", "0.2", ...NO_REPORTS, ...flags, "--", ...command], { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  const seen = async (read: () => string, wanted: string): Promise<void> => {
    while (!read().includes(wanted)) {
      if (child.exitCode !== null) throw new Error(`the watcher ended without "${wanted}":\n${err}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  return {
    child,
    // Read on demand: a command that writes nothing has no pid to wait for.
    get pid() {
      return seen(() => out, "\n").then(() => Number(out.split("\n")[0]));
    },
    said: (text) => seen(() => err, text),
    exit: once(child, "exit").then(([code]) => code as number),
    record: async () => (await readFile(record, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>),
    err: () => err,
  };
}

/** Looks until `done` says yes; the watched command of each test ends by itself, so a failure never hangs. */
const until = async (done: () => boolean | Promise<boolean>, over: () => boolean, what: string): Promise<void> => {
  while (!(await done())) {
    if (over()) throw new Error(`ended without ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
const read = (file: string): Promise<string> => readFile(join(folder, file), "utf8").then((body) => body, () => "");

/** Whether the process still runs: one that ended and waits to be reaped does not. */
const alive = (pid: number): boolean => {
  try {
    return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z");
  } catch {
    return false;
  }
};

const gone = async (pid: number): Promise<void> => {
  // Killed, then taken away by its parent or by the system: `kill` throws once the pid is gone.
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe("UN-49 the watcher stops a run for a proven cause only", () => {
  it("UN-49 it stops the run and records why when the owner of the run is gone", async () => {
    const owner = spawn("sleep", ["30"]);
    const watched = watch(["--owner", String(owner.pid)], fakeRun("wait"));
    const pid = await watched.pid;
    // The owner read the output of the watcher: its pipes close with it, and the watcher still has to stop the run.
    watched.child.stdout?.destroy();
    watched.child.stderr?.destroy();
    owner.kill("SIGKILL");
    expect(await watched.exit).toBe(3);
    await gone(pid);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "lost" }]);
  });

  it("UN-49 it stops the run when the commit it tests was replaced", async () => {
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd: folder });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const watched = watch(["--no-owner", "--ref", "main"], fakeRun("wait"));
    await watched.pid;
    git("commit", "-q", "--allow-empty", "-m", "two");
    expect(await watched.exit).toBe(3);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "useless result" }]);
  });

  it("UN-49 it stops the run when the free disk is under the floor", async () => {
    const watched = watch(["--no-owner", "--disk-floor-mb", "1e12"], fakeRun("wait"));
    expect(await watched.exit).toBe(3);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "danger" }]);
  });

  it("UN-49 a run that does not move is reported with its facts and goes on to its own end", async () => {
    const watched = watch(["--no-owner", "--still-looks", "3", "--cpu-floor-s", "0.15"], fakeRun("wait"));
    // The facts name the command only while it runs: it is released once they are in the record.
    await until(async () => (await read("record.jsonl")).includes("\n"), () => watched.child.exitCode !== null, "the report");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    const [report] = await watched.record();
    expect(report).toMatchObject({ kind: "NO PROGRESS" });
    expect(String(report?.["commands"])).toContain(String(await watched.pid));
  });

  it("UN-49 a run that uses the CPU while nothing ends is reported and not stopped", async () => {
    const watched = watch(["--no-owner", "--busy-looks", "3", "--cpu-floor-s", "0.02"], fakeRun("spin"));
    await watched.said("NO TEST ENDS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
  });

  /** A record that the start accepts and that cannot be written afterwards: its folder is taken away. */
  const lostRecord = async (): Promise<{ record: string; remove: () => Promise<void> }> => {
    await mkdir(join(folder, "records"));
    return { record: join(folder, "records", "record.jsonl"), remove: () => rm(join(folder, "records"), { recursive: true }) };
  };

  it("UN-49 it ends the run and says it when the stop cannot be recorded", async () => {
    const { record, remove } = await lostRecord();
    const owner = spawn("sleep", ["30"]);
    const watched = watch(["--owner", String(owner.pid)], fakeRun("wait"), record);
    const pid = await watched.pid;
    await remove();
    owner.kill("SIGKILL");
    expect(await watched.exit).toBe(3);
    await gone(pid);
    await watched.said("not recorded");
  });

  it("UN-49 it ends the run on a signal when the stop cannot be recorded", async () => {
    const { record, remove } = await lostRecord();
    const watched = watch(["--no-owner"], fakeRun("wait"), record);
    const pid = await watched.pid;
    await remove();
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    await gone(pid);
    await watched.said("not recorded");
  });

  it("UN-49 an alert that cannot be recorded leaves the watcher and the result of the run as they are", async () => {
    const { record } = await lostRecord();
    const watched = watch(["--no-owner", "--still-looks", "3", "--cpu-floor-s", "0.15"], fakeRun("wait", join(folder, "records")), record);
    await watched.said("not recorded");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
  });

  it("UN-49 a wrong usage is refused with one line and 2 before the command starts", async () => {
    const started = join(folder, "started");
    const mark = [process.execPath, "-e", 'require("node:fs").writeFileSync(process.argv[1], "")', started];
    const wrong = [
      ["--still-look", "3"],
      ["--still-looks", "2.5"],
      ["--busy-looks", "1e9"],
      ["--interval-s", "3000000"],
      ["--record", join(folder, "missing", "record.jsonl")],
      ["--record", folder],
    ];
    for (const flags of wrong) {
      const child = spawn(process.execPath, [WATCHER, "--no-owner", ...flags, "--", ...mark], { cwd: folder, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
      const [code] = (await once(child, "close")) as [number];
      expect({ flags, code, lines: err.trim().split("\n").length }).toEqual({ flags, code: 2, lines: 1 });
    }
    expect(await readdir(folder)).not.toContain("started");
  });

  it("UN-49 a slow reader gets every byte of the output, the errors and the end by a signal of the command", async () => {
    const command = ["sh", "-c", "head -c 5000000 /dev/zero; echo told >&2; kill -TERM $$"];
    const child = spawn(process.execPath, [WATCHER, "--no-owner", "--record", join(folder, "record.jsonl"), "--", ...command], { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
    let bytes = 0;
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
    child.stdout.on("data", (chunk: Buffer) => (bytes += chunk.length));
    // The reader is busy while the command writes and ends.
    child.stdout.pause();
    const closed = once(child, "close");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    child.stdout.resume();
    expect((await closed)[0]).toBe(143);
    expect(bytes).toBe(5_000_000);
    expect(err.split("\n")).toContain("told");
  });

  /**
   * A signal to the watcher once its command has ended, when the file `waiting` is there. The command leaves a process
   * behind that writes the progress file again once the watcher has taken it away (`cleared`), when the watcher only waits
   * for its reader. The command ends once the watcher has seen that process (`go`); each loop gives up after 20 to 30 s.
   */
  const signalAfterEnd = async (fault: object, waiting: "cleared" | "draining", reads: boolean) => {
    const rounds = (test: string): string => `i=0; while ${test} [ $i -lt 1000 ]; do i=$((i+1)); sleep 0.02`;
    const progress = '"$FX_WATCH_PROGRESS"';
    const leftBehind = `${rounds(`[ -e ${progress} ] &&`)}; done; : > cleared; ${rounds("")}; echo null > ${progress}; done`;
    const script = `echo null > ${progress}; (${leftBehind}) > /dev/null 2>&1 & echo $! > left.pid; ${rounds("[ ! -e go ] &&")}; done; head -c 5000000 /dev/zero`;
    const env = { ...process.env, TMPDIR: folder, FX_TEST_FAULT: JSON.stringify(fault) };
    const flags = ["--no-owner", "--record", join(folder, "record.jsonl"), "--interval-s", "0.2", ...NO_REPORTS];
    const child = spawn(process.execPath, ["--import", fixture("fault.cjs"), WATCHER, ...flags, "--", "sh", "-c", script], { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pause();
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
    const exit = once(child, "exit");
    const over = (): boolean => child.exitCode !== null;
    await until(async () => (await read("left.pid")).endsWith("\n"), over, "the process left behind");
    // Only a look that has read the processes says one of these; the first of the two may have read them before.
    const seen = (): number => err.split(/ (?:ADVANCING|STILL)\b/).length;
    const before = seen();
    await until(() => seen() >= before + 2, over, "two looks");
    await writeFile(join(folder, "go"), "");
    await until(async () => (await readdir(folder)).includes(waiting), over, "the wait for the reader");
    child.kill("SIGTERM");
    if (reads) child.stdout.resume();
    // It reads after 30 s, so that a watcher that the signal does not end makes the test fail and not hang.
    let readLate = false;
    const late = setTimeout(() => {
      readLate = true;
      child.stdout.resume();
    }, 30_000);
    const [code] = (await exit) as [number];
    clearTimeout(late);
    child.stdout.destroy();
    const left = Number(await read("left.pid"));
    const running = alive(left);
    const progressFiles = (await readdir(folder)).filter((name) => name.startsWith("fx-watch-progress-")).length;
    if (running) process.kill(left, "SIGKILL");
    return { code, readLate, running, progressFiles };
  };

  it.each([
    ["ends the wait for a reader that does not read", {}, "cleared", false],
    ["that comes while the progress file is taken away does so too", { progress: "held" }, "cleared", false],
    ["that comes just after the end of the command does so too", { drain: "held" }, "draining", false],
    ["counts for a reader that reads again at once", {}, "cleared", true],
  ] as const)("UN-49 a signal %s, and nothing the command left behind stays", async (_, fault, waiting, reads) => {
    expect(await signalAfterEnd(fault, waiting, reads)).toEqual({ code: 143, readLate: false, running: false, progressFiles: 0 });
  });

  it("UN-49 a signal after the end of the command records the process that it cannot end", async () => {
    expect(await signalAfterEnd({ keep: true }, "cleared", false)).toMatchObject({ code: 143, readLate: false, running: true });
    expect(JSON.parse(await read("record.jsonl"))).toMatchObject({ kind: "stop", cause: "signal", left: expect.stringContaining("processes still there") as unknown });
  });

  it("UN-49 a reader that closed its pipe does not keep the watcher", async () => {
    const child = spawn(process.execPath, [WATCHER, "--no-owner", "--record", join(folder, "record.jsonl"), "--", "head", "-c", "5000000", "/dev/zero"], { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
    const exit = once(child, "exit");
    child.stdout.once("data", () => child.stdout.destroy());
    expect((await exit)[0]).toBe(0);
  });

  it("UN-49 a stop ends a process whose group leader and parent ended during the run", async () => {
    // Each step of fixtures/watch/tree.cjs waits for the test, which waits for two looks of the watcher.
    const watched = watch(["--no-owner"], [process.execPath, fixture("tree.cjs")]);
    await watched.pid;
    let looks = 0;
    watched.child.stderr?.on("data", (chunk: Buffer) => (looks += chunk.toString().split(/ ADVANCING| STILL| UNKNOWN/).length - 1));
    const twoLooks = async (): Promise<void> => {
      const wanted = looks + 2;
      await until(() => looks >= wanted, () => watched.child.exitCode !== null, "two looks");
    };
    await twoLooks();
    await writeFile(join(folder, "go-leave"), "");
    await twoLooks();
    await writeFile(join(folder, "go-spawn"), "");
    await until(async () => (await read("left.pid")) !== "", () => watched.child.exitCode !== null, "the last process");
    const left = Number(await read("left.pid"));
    await twoLooks();
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    const running = alive(left);
    if (running) process.kill(left, "SIGKILL");
    expect(running).toBe(false);
  });

  it("UN-49 an owner that ended and that nobody has reaped is gone", async () => {
    // The shell becomes `sleep`, which never reads the exit code of its child: killed, the child stays in state Z.
    const parent = spawn("sh", ["-c", "sleep 30 & echo $!; exec sleep 30"], { stdio: ["ignore", "pipe", "ignore"] });
    const [first] = (await once(parent.stdout, "data")) as [Buffer];
    const owner = Number(String(first));
    const watched = watch(["--owner", String(owner)], fakeRun("wait"));
    const pid = await watched.pid;
    process.kill(owner, "SIGKILL");
    expect(await watched.exit).toBe(3);
    await gone(pid);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "lost" }]);
    parent.kill("SIGKILL");
  });

  it("UN-49 it shows the progress of its own run only, and leaves no progress file", async () => {
    // The shell of the fixture writes a file under the pid that the watcher then has.
    const env = { ...process.env, TMPDIR: folder, FX_TEST_NODE: process.execPath, FX_TEST_WATCHER: WATCHER };
    const child = spawn("sh", [fixture("earlier-progress.sh")], { cwd: folder, env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
    expect((await once(child, "close"))[0]).toBe(0);
    expect(err).not.toContain("files");
    const named = await read("named");
    expect(named).not.toBe(join(folder, `fx-watch-progress-${String(child.pid)}.json`));
    expect((await readdir(folder)).filter((name) => join(folder, name).startsWith(named))).toEqual([]);
  });

  it("UN-49 the Vitest reporter names a file that hangs while it is imported", async () => {
    await writeFile(join(folder, "vitest.config.mjs"), "export default { test: { globals: true } };\n");
    await writeFile(
      join(folder, "hung.test.js"),
      `import { existsSync, writeFileSync } from "node:fs";\nwriteFileSync("imported", "");\nconst end = Date.now() + 20_000;\nwhile (!existsSync("release")) {\n  if (Date.now() > end) throw new Error("never released");\n  await new Promise((resolve) => setTimeout(resolve, 20));\n}\nit("one", () => {});\n`,
    );
    const progress = join(folder, "progress.json");
    const child = spawn(process.execPath, [VITEST, "run", "--root", folder, `--reporter=${REPORTER}`], { cwd: folder, env: { ...process.env, FX_WATCH_PROGRESS: progress }, stdio: "ignore" });
    const exit = once(child, "exit");
    await until(async () => (await read("progress.json")).includes("hung.test.js"), () => child.exitCode !== null, "the name of the hung file");
    await writeFile(join(folder, "release"), "");
    expect((await exit)[0]).toBe(0);
  });

  it("UN-49 the Vitest reporter writes how far a run is", async () => {
    await writeFile(join(folder, "vitest.config.mjs"), "export default { test: { globals: true } };\n");
    await writeFile(join(folder, "one.test.js"), 'it("one", () => {});\nit("two", () => {});\n');
    const progress = join(folder, "progress.json");
    execFileSync(process.execPath, [VITEST, "run", "--root", folder, `--reporter=${REPORTER}`], { cwd: folder, env: { ...process.env, FX_WATCH_PROGRESS: progress }, stdio: "pipe" });
    expect(JSON.parse(await readFile(progress, "utf8"))).toEqual({ filesTotal: 1, filesDone: 1, testsEnded: 2, running: [] });
  });

  /** The lines of the looks written so far. */
  const looks = (watched: Watch): number => watched.err().split(/ (?:ADVANCING|STILL|UNKNOWN)\b/).length - 1;
  const moreLooks = async (watched: Watch, more: number): Promise<void> => {
    const wanted = looks(watched) + more;
    await until(() => looks(watched) >= wanted, () => watched.child.exitCode !== null, `${String(more)} looks`);
  };
  const alerts = (watched: Watch, kind: string): number => watched.err().split(` ${kind}: the run goes on`).length - 1;

  interface Fault {
    readonly table?: "start" | "file" | "once" | "stop" | "between" | { readonly from: number } | { readonly until: number };
    readonly keep?: true | "until-signal";
    readonly facts?: "silent" | "after-signal";
    readonly progress?: "more" | "lost";
    readonly reader?: "away";
  }

  /** The watcher with a fault put in it from outside (fixtures/watch/fault.cjs). */
  const faulty = (fault: Fault, flags: readonly string[], command: readonly string[]): Watch =>
    watch(flags, command, join(folder, "record.jsonl"), ["--import", fixture("fault.cjs")], { ...process.env, FX_TEST_FAULT: JSON.stringify(fault) });

  it("UN-49 a run whose tests do not end is reported while it prints, with how far it is, also once that cannot be read", async () => {
    const watched = faulty({ progress: "lost" }, ["--no-owner", "--busy-looks", "3"], fakeRun("progress"));
    await watched.said("5/9 files");
    // The first look that sees the file starts the count again: the report after it is made with the file.
    const since = (): string => watched.err().slice(watched.err().indexOf("5/9 files"));
    await until(() => /NO TEST ENDS: the run goes on.*\n/.test(since()), () => watched.child.exitCode !== null, "the report");
    expect(since()).not.toContain("no progress file exists");
    await until(async () => (await read("record.jsonl")).includes('"testsEnded":40'), () => watched.child.exitCode !== null, "the facts");
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    // The first report can come before the file is there: the last one is made with it.
    expect((await watched.record()).slice(-2)).toMatchObject([
      { kind: "NO TEST ENDS", progress: { testsEnded: 40 } },
      { kind: "stop", test: ["a.test.ts"] },
    ]);
  });

  /** A command that starts a process in its own session, writes its pid to `left.pid` and waits. */
  const withDetached = [process.execPath, "-e", `const c = require("node:child_process").spawn("sleep", ["30"], { stdio: "ignore", detached: true }); require("node:fs").writeFileSync("left.pid", String(c.pid)); c.unref(); setTimeout(() => {}, 30_000);`];

  it("UN-49 a run without a progress file is reported once, whatever it does, and is not stopped", async () => {
    const watched = watch(["--no-owner", "--busy-looks", "3"], fakeRun("bursts"));
    await watched.said("no progress file exists");
    await moreLooks(watched, 8);
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    expect(await watched.record()).toMatchObject([{ kind: "NO TEST ENDS", progress: null }]);
  });

  it("UN-49 test files that end keep a run from being reported", async () => {
    const watched = faulty({ progress: "more" }, ["--no-owner", "--busy-looks", "3"], fakeRun("wait"));
    await moreLooks(watched, 10);
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    expect(await read("record.jsonl")).toBe("");
  });

  it("UN-49 a report made at a look that cannot read the processes holds those of the last reading", async () => {
    const watched = faulty({ table: { from: 2 } }, ["--no-owner", "--busy-looks", "6", "--interval-s", "0.5"], fakeRun("print"));
    const pid = await watched.pid;
    await moreLooks(watched, 4);
    // The last reading that worked is before this time, and the report after it.
    const later = Date.now();
    await watched.said("NO TEST ENDS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    const [report] = await watched.record();
    const process = expect.objectContaining({ pid, state: expect.any(String) as unknown, cpuMs: expect.any(Number) as unknown }) as unknown;
    expect(report).toMatchObject({ kind: "NO TEST ENDS", processes: expect.arrayContaining([process]) as unknown });
    expect(Date.parse(String(report?.["processesReadAt"]))).toBeLessThanOrEqual(later);
    expect(Date.parse(String(report?.["statesReadAt"]))).toBeLessThanOrEqual(later);
  });

  it("UN-49 a report holds the processes read between two looks when no look can read them", async () => {
    const watched = faulty({ table: "between" }, ["--no-owner", "--busy-looks", "3"], fakeRun("print"));
    const pid = await watched.pid;
    await watched.said("NO TEST ENDS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    expect(await watched.record()).toMatchObject([{ kind: "NO TEST ENDS", processesReadAt: expect.any(String) as unknown, processes: expect.arrayContaining([expect.objectContaining({ pid })]) as unknown }]);
  });

  it("UN-49 a report waits for the first reading of the processes", async () => {
    const watched = faulty({ table: { until: 4 } }, ["--no-owner", "--busy-looks", "2"], fakeRun("print"));
    const pid = await watched.pid;
    await watched.said("NO TEST ENDS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    const [report, ...more] = await watched.record();
    expect(more).toEqual([]);
    expect(report).toMatchObject({ kind: "NO TEST ENDS", processes: expect.arrayContaining([expect.objectContaining({ pid })]) as unknown });
    expect(report).not.toHaveProperty("processesReadAt");
  });

  it("UN-49 after a stop no look is written, and the stop says and records the processes that stay", async () => {
    // Nothing can end it here: it is released once the watcher is gone.
    const watched = faulty({ keep: true }, ["--no-owner"], fakeRun("wait"));
    const pid = await watched.pid;
    await moreLooks(watched, 1);
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    await writeFile(join(folder, "release"), "");
    await gone(pid);
    const after = watched.err().slice(watched.err().indexOf("STOPPED (signal)"));
    expect(after).toContain("processes still there");
    expect(after).not.toMatch(/ (?:ADVANCING|STILL|UNKNOWN|NO PROGRESS|NO TEST ENDS)\b/);
    expect(await watched.record()).toMatchObject([{ kind: "stop", left: expect.stringContaining("processes still there") as unknown }]);
  });

  it("UN-49 a signal ends the wait for the reader when the command never started", async () => {
    const watched = faulty({ reader: "away" }, ["--no-owner"], [join(folder, "no-such-command")]);
    await until(async () => (await readdir(folder)).includes("waiting"), () => watched.child.exitCode !== null, "the wait for the reader");
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    expect(await readdir(folder)).not.toContain("read-late");
  });

  it("UN-49 a signal that comes during a stop for a cause gives the exit code, and the record keeps the cause", async () => {
    const watched = faulty({ keep: "until-signal" }, ["--no-owner", "--disk-floor-mb", "1e12"], fakeRun("wait"));
    await until(async () => (await readdir(folder)).includes("kept"), () => watched.child.exitCode !== null, "the stop");
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    expect(await watched.record()).toMatchObject([{ kind: "stop", cause: "danger" }]);
  });

  it("UN-49 facts that arrive during a stop are not recorded, and the stop says which report is missing", async () => {
    // The stop lasts, as nothing can end the run; the tool of the facts answers once the stop has begun.
    const watched = faulty({ keep: true, facts: "after-signal" }, ["--no-owner", "--still-looks", "2"], fakeRun("wait"));
    const pid = await watched.pid;
    await watched.said("NO PROGRESS");
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    await writeFile(join(folder, "release"), "");
    await gone(pid);
    expect(watched.err()).toContain("the facts of NO PROGRESS are not recorded");
    expect(await watched.record()).toMatchObject([{ kind: "stop", notRecorded: ["NO PROGRESS"] }]);
  });

  it("UN-49 an owner that does not run and a ref without a commit are refused before the command starts", async () => {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: folder });
    const mark = [process.execPath, "-e", 'require("node:fs").writeFileSync("started", "")'];
    // No process has this pid: it is above what any system gives.
    const noOwner = watch(["--owner", "2147483646"], mark);
    expect(await noOwner.exit).toBe(2);
    expect(noOwner.err()).toContain("is not a process that runs");
    const noCommit = watch(["--no-owner", "--ref", "nothing"], mark);
    expect(await noCommit.exit).toBe(2);
    expect(noCommit.err()).toContain("names no commit");
    expect(await readdir(folder)).not.toContain("started");
  });

  it("UN-49 a stop says and records that processes may stay when they cannot be read", async () => {
    const watched = faulty({ table: "stop" }, ["--no-owner"], fakeRun("wait"));
    const pid = await watched.pid;
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    await gone(pid);
    expect(watched.err()).toContain("could not be read");
    expect(await watched.record()).toMatchObject([{ kind: "stop", left: expect.stringContaining("could not be read") as unknown }]);
  });

  it("UN-49 a stop reads the processes again after a reading that failed", async () => {
    const watched = faulty({ table: "once" }, ["--no-owner"], withDetached);
    await until(async () => (await read("left.pid")) !== "", () => watched.child.exitCode !== null, "the detached process");
    await moreLooks(watched, 2);
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    const left = Number(await read("left.pid"));
    const running = alive(left);
    if (running) process.kill(left, "SIGKILL");
    expect(running).toBe(false);
  });

  it("UN-49 a look that reaches both limits gives both reports", async () => {
    // It writes nothing and uses no CPU. The first look sees a new process: the third is the second still one and the third
    // in which no test ended. It is ended only once both reports are in the record.
    const watched = watch(["--no-owner", "--still-looks", "2", "--busy-looks", "3"], ["sleep", "60"]);
    await until(async () => (await read("record.jsonl")).split("\n").length > 2, () => watched.child.exitCode !== null, "two reports");
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    const entries = await watched.record();
    expect(entries.map((entry) => entry["kind"]).sort()).toEqual(["NO PROGRESS", "NO TEST ENDS", "stop"]);
    // Both reports are in the record: the stop names none as missing.
    expect(entries.at(-1)).not.toHaveProperty("notRecorded");
    expect(watched.err()).not.toContain("are not recorded");
  });

  it("UN-49 one row of still looks gives one report, the next row another, and a look that reads nothing gives none", async () => {
    const watched = faulty({ table: "file" }, ["--no-owner", "--still-looks", "2"], fakeRun("wait"));
    await watched.said("NO PROGRESS");
    await writeFile(join(folder, "no-table"), "");
    await until(() => watched.err().split(" UNKNOWN").length > 3, () => watched.child.exitCode !== null, "three unreadable looks");
    expect(alerts(watched, "NO PROGRESS")).toBe(1);
    await rm(join(folder, "no-table"));
    // One line of output ends the row of still looks.
    await writeFile(join(folder, "release-move"), "");
    await until(() => alerts(watched, "NO PROGRESS") >= 2, () => watched.child.exitCode !== null, "a second report");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
  });

  it("UN-49 a tool of the facts that does not answer does not hold back the result of the run", async () => {
    const watched = faulty({ facts: "silent" }, ["--no-owner", "--still-looks", "2"], fakeRun("wait"));
    await watched.said("NO PROGRESS");
    await writeFile(join(folder, "release"), "");
    const released = performance.now();
    expect(await watched.exit).toBe(7);
    // Ended 5 s after the command: well before the 60 s that the tool would otherwise get.
    expect(performance.now() - released).toBeLessThan(45_000);
    const [report] = await watched.record();
    expect(report).toMatchObject({ kind: "NO PROGRESS", commands: expect.stringContaining("not read") as unknown });
    // The record holds command lines: it is for its owner only.
    expect((await stat(join(folder, "record.jsonl"))).mode & 0o777).toBe(0o600);
  });

  it("UN-49 a slow git at the start does not refuse a good ref", async () => {
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd: folder });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    await mkdir(join(folder, "bin"));
    await copyFile(fixture("slow-git.sh"), join(folder, "bin", "git"));
    await chmod(join(folder, "bin", "git"), 0o755);
    const env = { ...process.env, PATH: `${join(folder, "bin")}:${process.env["PATH"] ?? ""}`, FX_TEST_GIT: real };
    const watched = watch(["--no-owner", "--ref", "main", "--interval-s", "30"], [process.execPath, "-e", "process.exit(7)"], join(folder, "record.jsonl"), [], env);
    expect(await watched.exit).toBe(7);
  });

  it("UN-49 a ref that cannot be read at a look stops nothing and ends nothing", async () => {
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd: folder });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const watched = watch(["--no-owner", "--ref", "main"], fakeRun("wait"), join(folder, "record.jsonl"), [], { ...process.env, GIT_CEILING_DIRECTORIES: join(folder, "..") });
    await watched.pid;
    await rm(join(folder, ".git"), { recursive: true });
    await moreLooks(watched, 3);
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
  });

  it("UN-49 a reading that fails at the start is told as that, not as a wrong owner or ref", async () => {
    const noTable = faulty({ table: "start" }, ["--owner", String(process.pid)], ["true"]);
    expect(await noTable.exit).toBe(2);
    expect(noTable.err()).toContain("could not be read");
    expect(noTable.err()).not.toContain("is not a process");
    // Not a repository: git cannot tell whether the ref names a commit.
    const noGit = watch(["--no-owner", "--ref", "main"], ["true"], join(folder, "record.jsonl"), [], { ...process.env, GIT_CEILING_DIRECTORIES: join(folder, "..") });
    expect(await noGit.exit).toBe(2);
    expect(noGit.err()).toContain("could not be read");
    expect(noGit.err()).not.toContain("names no commit");
  });
});
