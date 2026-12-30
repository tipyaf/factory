import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const WATCHER = join(import.meta.dirname, "../../watch-run.ts");
const VITEST = join(import.meta.dirname, "../../../node_modules/vitest/vitest.mjs");
const REPORTER = join(import.meta.dirname, "../../watch-reporter.ts");

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "fx-watch-test-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/**
 * A fake run: it writes its pid, then does `work` until the file `release` is there, and ends with 7. It ends by itself
 * after 30 s too, so that a watcher that fails to stop it makes a test fail and not hang.
 */
const fakeRun = (work: "wait" | "spin"): string[] => {
  const release = JSON.stringify(join(folder, "release"));
  const check = `if (require("node:fs").existsSync(${release}) || Date.now() > end) process.exit(Date.now() > end ? 9 : 7);`;
  const body = work === "wait" ? `setInterval(() => { ${check} }, 100);` : `for (;;) { ${check} }`;
  return [process.execPath, "-e", `const end = Date.now() + 30_000; console.log(process.pid); ${body}`];
};

interface Watch {
  readonly child: ChildProcess;
  readonly pid: Promise<number>;
  readonly said: (text: string) => Promise<void>;
  readonly exit: Promise<number>;
  readonly record: () => Promise<Record<string, unknown>[]>;
  readonly err: () => string;
}

function watch(flags: readonly string[], command: readonly string[], record = join(folder, "record.jsonl"), nodeFlags: readonly string[] = [], env = process.env): Watch {
  const child = spawn(process.execPath, [...nodeFlags, WATCHER, "--record", record, "--interval-s", "0.2", ...flags, "--", ...command], { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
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
    await watched.said("NO PROGRESS");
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
    const { record, remove } = await lostRecord();
    const watched = watch(["--no-owner", "--still-looks", "3", "--cpu-floor-s", "0.15"], fakeRun("wait"), record);
    await watched.pid;
    await remove();
    await watched.said("not recorded");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
  });

  it("UN-49 a wrong usage is refused with one line and 2 before the command starts", async () => {
    const started = join(folder, "started");
    const mark = [process.execPath, "-e", `require("node:fs").writeFileSync(${JSON.stringify(started)}, "")`];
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

  it("UN-49 a slow reader gets every byte of the output", async () => {
    const child = spawn(process.execPath, [WATCHER, "--no-owner", "--record", join(folder, "record.jsonl"), "--", "head", "-c", "5000000", "/dev/zero"], { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
    let bytes = 0;
    child.stdout.on("data", (chunk: Buffer) => (bytes += chunk.length));
    // The reader is busy while the command writes and ends.
    child.stdout.pause();
    const closed = once(child, "close");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    child.stdout.resume();
    expect((await closed)[0]).toBe(0);
    expect(bytes).toBe(5_000_000);
  });

  it("UN-49 a reader that closed its pipe does not keep the watcher", async () => {
    const child = spawn(process.execPath, [WATCHER, "--no-owner", "--record", join(folder, "record.jsonl"), "--", "head", "-c", "5000000", "/dev/zero"], { cwd: folder, stdio: ["ignore", "pipe", "ignore"] });
    const exit = once(child, "exit");
    child.stdout.once("data", () => child.stdout.destroy());
    expect((await exit)[0]).toBe(0);
  });

  it("UN-49 a stop ends a process whose group leader and parent ended during the run", async () => {
    // The command starts a leader in its own session; the leader starts a process that, once both are gone, starts one
    // more and ends. Each step waits for the test, which waits for two looks of the watcher.
    const step = (name: string): string =>
      `const fs = require("node:fs"); const end = Date.now() + 30_000; const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(join(folder, name))}) || Date.now() > end) { clearInterval(t); next(); } }, 20);`;
    const pidFile = JSON.stringify(join(folder, "left.pid"));
    const member = `${step("go-spawn")} function next() { const c = require("node:child_process").spawn("sleep", ["30"], { stdio: "ignore" }); fs.writeFileSync(${pidFile}, String(c.pid)); c.unref(); }`;
    const leader = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(member)}], { stdio: "ignore" }).unref(); ${step("go-leave")} function next() { process.exit(0); }`;
    const command = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(leader)}], { stdio: "ignore", detached: true }).unref(); console.log(process.pid); setTimeout(() => {}, 30_000);`;
    const watched = watch(["--no-owner"], [process.execPath, "-e", command]);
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
    const old = `'{"filesTotal":9,"filesDone":5,"testsEnded":40,"running":["old.test.ts"]}'`;
    // The shell writes a file under the pid that the watcher then has, as an earlier watcher of that pid would have left it.
    const script = `echo ${old} > "$TMPDIR/fx-watch-progress-$$.json"; exec "$0" "$1" --no-owner --record "$TMPDIR/record.jsonl" --interval-s 0.2 -- sh -c 'printf %s "$FX_WATCH_PROGRESS" > "$TMPDIR/named"; echo "{}" > "$FX_WATCH_PROGRESS.part"; sleep 1'`;
    const child = spawn("sh", ["-c", script, process.execPath, WATCHER], { cwd: folder, env: { ...process.env, TMPDIR: folder }, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
    expect((await once(child, "close"))[0]).toBe(0);
    expect(err).not.toContain("files");
    const named = await read("named");
    expect(named).not.toBe(join(folder, `fx-watch-progress-${String(child.pid)}.json`));
    expect((await readdir(folder)).filter((name) => join(folder, name).startsWith(named))).toEqual([]);
  });

  it("UN-49 a run whose tests do not end is reported while it prints, and a file that ends starts the count again", async () => {
    const release = JSON.stringify(join(folder, "release"));
    const body = `const fs = require("node:fs"); const end = Date.now() + 30_000; fs.writeFileSync(process.env.FX_WATCH_PROGRESS, JSON.stringify({ filesTotal: 9, filesDone: 5, testsEnded: 40, running: ["a.test.ts"] })); setInterval(() => { console.log("line"); if (fs.existsSync(${release}) || Date.now() > end) process.exit(Date.now() > end ? 9 : 7); }, 50);`;
    const watched = watch(["--no-owner", "--busy-looks", "3"], [process.execPath, "-e", body]);
    await watched.said("NO TEST ENDS");
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    expect(await watched.record()).toMatchObject([{ kind: "NO TEST ENDS" }]);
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

  /**
   * The watcher with a fault put in it from outside. `table`: the process table cannot be read, from the start, while the
   * file `no-table` is there, or once or always after SIGTERM. `keep`: SIGKILL does nothing. `slowFacts`: a tool that
   * gathers the facts needs 25 s.
   */
  const faulty = async (fault: { table?: "start" | "file" | "once" | "stop"; keep?: true; slowFacts?: true }, flags: readonly string[], command: readonly string[]): Promise<Watch> => {
    const preload = join(folder, "fault.mjs");
    await writeFile(preload, `import cp from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";
const fault = ${JSON.stringify(fault)};
let signalled = false;
let failed = false;
process.prependListener("SIGTERM", () => { signalled = true; });
const noTable = () => {
  const now = fault.table === "start" || (fault.table === "file" && existsSync("no-table")) || (fault.table === "stop" && signalled) || (fault.table === "once" && signalled && !failed);
  failed ||= now;
  return now;
};
const { readdir } = fs;
fs.readdir = (path, ...rest) => (String(path) === "/proc" && noTable() ? Promise.reject(new Error("no table")) : readdir(path, ...rest));
const { execFile } = cp;
const custom = execFile[promisify.custom];
const swap = (file, args, options) => {
  if (file === "/bin/ps" && args.includes("pid=,ppid=,pgid=,lstart=") && noTable()) return ["/usr/bin/false", [], options];
  if (fault.slowFacts && file === "/bin/ps" && args.includes("pid=,command=")) return ["/bin/sleep", ["25"], options];
  return [file, args, options];
};
cp.execFile = Object.assign((file, args, ...rest) => execFile(file, args, ...rest), { [promisify.custom]: (file, args, options) => custom(...swap(file, args, options)) });
if (fault.keep) {
  const { kill } = process;
  process.kill = (pid, signal) => (signal === "SIGKILL" ? true : kill.call(process, pid, signal));
}
syncBuiltinESMExports();
`);
    return watch(flags, command, join(folder, "record.jsonl"), ["--import", preload]);
  };

  /** A command that starts a process in its own session, writes its pid to `left.pid` and waits. */
  const withDetached = [process.execPath, "-e", `const c = require("node:child_process").spawn("sleep", ["30"], { stdio: "ignore", detached: true }); require("node:fs").writeFileSync("left.pid", String(c.pid)); c.unref(); setTimeout(() => {}, 30_000);`];

  it("UN-49 a run without a progress file is reported once, whatever it does, and is not stopped", async () => {
    const release = JSON.stringify(join(folder, "release"));
    // It prints, starts processes and uses the CPU in bursts.
    const body = `const fs = require("node:fs"); const cp = require("node:child_process"); const end = Date.now() + 30_000; let n = 0; setInterval(() => { n += 1; if (n % 5 === 0) { console.log("line"); cp.spawn("true"); const t = Date.now(); while (Date.now() - t < 100); } if (fs.existsSync(${release}) || Date.now() > end) process.exit(Date.now() > end ? 9 : 7); }, 50);`;
    const watched = watch(["--no-owner", "--busy-looks", "3", "--still-looks", "1000"], [process.execPath, "-e", body]);
    await watched.said("no progress file exists");
    await moreLooks(watched, 8);
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    expect(await watched.record()).toMatchObject([{ kind: "NO TEST ENDS", progress: null }]);
  });

  it("UN-49 test files that end keep a run from being reported", async () => {
    const release = JSON.stringify(join(folder, "release"));
    const body = `const fs = require("node:fs"); const end = Date.now() + 30_000; let done = 0; setInterval(() => { done += 1; fs.writeFileSync(process.env.FX_WATCH_PROGRESS + ".part", JSON.stringify({ filesTotal: 9999, filesDone: done, testsEnded: 40, running: [] })); fs.renameSync(process.env.FX_WATCH_PROGRESS + ".part", process.env.FX_WATCH_PROGRESS); if (fs.existsSync(${release}) || Date.now() > end) process.exit(Date.now() > end ? 9 : 7); }, 50);`;
    const watched = watch(["--no-owner", "--busy-looks", "10"], [process.execPath, "-e", body]);
    await moreLooks(watched, 25);
    await writeFile(join(folder, "release"), "");
    expect(await watched.exit).toBe(7);
    expect(await read("record.jsonl")).toBe("");
  });

  it("UN-49 after a stop no look is written, and the stop says and records the processes that stay", async () => {
    // It ends by itself after 9 s: nothing can end it here.
    const watched = await faulty({ keep: true }, ["--no-owner"], ["sleep", "9"]);
    await moreLooks(watched, 1);
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    const after = watched.err().slice(watched.err().indexOf("STOPPED (signal)"));
    expect(after).toContain("processes still there");
    expect(after).not.toMatch(/ (?:ADVANCING|STILL|UNKNOWN|NO PROGRESS|NO TEST ENDS)\b/);
    expect(await watched.record()).toMatchObject([{ kind: "stop", left: expect.stringContaining("processes still there") as unknown }]);
  });

  it("UN-49 a stop says and records that processes may stay when they cannot be read", async () => {
    const watched = await faulty({ table: "stop" }, ["--no-owner"], fakeRun("wait"));
    const pid = await watched.pid;
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
    await gone(pid);
    expect(watched.err()).toContain("could not be read");
    expect(await watched.record()).toMatchObject([{ kind: "stop", left: expect.stringContaining("could not be read") as unknown }]);
  });

  it("UN-49 a stop reads the processes again after a reading that failed", async () => {
    const watched = await faulty({ table: "once" }, ["--no-owner"], withDetached);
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
    // The first look sees a new process: the third is the second still one and the third in which no test ended.
    const watched = watch(["--no-owner", "--still-looks", "2", "--busy-looks", "3"], ["sleep", "3"]);
    expect(await watched.exit).toBe(0);
    expect((await watched.record()).map((entry) => entry["kind"]).sort()).toEqual(["NO PROGRESS", "NO TEST ENDS"]);
  });

  it("UN-49 one row of still looks gives one report, and a look that reads nothing gives none", async () => {
    const watched = await faulty({ table: "file" }, ["--no-owner", "--still-looks", "2"], ["sleep", "20"]);
    await watched.said("NO PROGRESS");
    await writeFile(join(folder, "no-table"), "");
    await until(() => watched.err().split(" UNKNOWN").length > 3, () => watched.child.exitCode !== null, "three unreadable looks");
    expect(alerts(watched, "NO PROGRESS")).toBe(1);
    await rm(join(folder, "no-table"));
    watched.child.kill("SIGTERM");
    expect(await watched.exit).toBe(143);
  });

  it("UN-49 a tool of the facts that does not answer does not hold back the result of the run", async () => {
    const started = performance.now();
    const watched = await faulty({ slowFacts: true }, ["--no-owner", "--still-looks", "2"], ["sleep", "3"]);
    expect(await watched.exit).toBe(0);
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(await watched.record()).toMatchObject([{ kind: "NO PROGRESS", commands: expect.stringContaining("not read") as unknown }]);
  });

  it("UN-49 a slow git at the start does not refuse a good ref", async () => {
    const git = (...args: string[]): void => void execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd: folder });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    await mkdir(join(folder, "bin"));
    await writeFile(join(folder, "bin", "git"), `#!/bin/sh\nsleep 2.5\nexec '${real}' "$@"\n`, { mode: 0o755 });
    const env = { ...process.env, PATH: `${join(folder, "bin")}:${process.env["PATH"] ?? ""}` };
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
    const noTable = await faulty({ table: "start" }, ["--owner", String(process.pid)], ["true"]);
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
