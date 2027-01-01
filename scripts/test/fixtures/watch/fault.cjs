/**
 * Loaded into the watcher by watch-run.test.ts (`--import`): it puts the faults named in FX_TEST_FAULT (JSON) in from
 * outside.
 * - `table`: the process table cannot be read: "start" from the start, "file" while the file `no-table` is there, "once"
 *   or "stop" once or always after SIGTERM; `{ from: n }` once n looks are written, `{ until: n }` before that;
 *   "between" at every reading but those made between two looks, which then come every 100 ms and not every 10 s.
 * - `keep`: SIGKILL does nothing, always or, with "until-signal", before SIGTERM; the file `kept` says that one was sent.
 * - `drain`: the wait of 200 ms after the end of the command begins (the file `draining`) and ends only after SIGTERM ("held").
 * - `facts`: a tool of the facts does not answer ("silent"), or answers once the watcher has SIGTERM ("after-signal").
 * - `progress`: each reading of the progress file says that one more test file has ended ("more"), or the file cannot be
 *   read once a look has said how many files are done ("lost"), or its removal ends only after SIGTERM ("held").
 * - `reader`: the empty write that tells that the reader has every byte (the file `waiting`) ends only after 30 s, and the
 *   file `read-late` then says so ("away").
 * The umask is 0: a file that the watcher makes has the mode that the watcher asks for, whatever the test's own umask.
 */
const { AsyncLocalStorage } = require("node:async_hooks");
const cp = require("node:child_process");
const { existsSync, writeFileSync } = require("node:fs");
const fs = require("node:fs/promises");
const { syncBuiltinESMExports } = require("node:module");
const { promisify } = require("node:util");

const fault = JSON.parse(process.env.FX_TEST_FAULT);
process.umask(0);
const between = new AsyncLocalStorage();
if (fault.table === "between") {
  const every = globalThis.setInterval;
  globalThis.setInterval = (call, ms, ...rest) => (ms === 10_000 ? every(() => between.run(true, call), 100) : every(call, ms, ...rest));
}
let signalled = false;
let failed = false;
let looks = 0;
let filesSaid = false;
process.prependListener("SIGTERM", () => {
  signalled = true;
  writeFileSync("signalled", "");
});

const write = process.stderr.write.bind(process.stderr);
process.stderr.write = (chunk, ...rest) => {
  if (/ (?:ADVANCING|STILL|UNKNOWN)\b/.test(String(chunk))) {
    looks += 1;
    filesSaid ||= /\d files$/m.test(String(chunk));
  }
  return write(chunk, ...rest);
};

const noTable = () => {
  const now =
    fault.table === "start" ||
    (fault.table === "file" && existsSync("no-table")) ||
    (fault.table === "stop" && signalled) ||
    (fault.table === "once" && signalled && !failed) ||
    (fault.table === "between" && between.getStore() !== true) ||
    looks >= (fault.table?.from ?? Infinity) ||
    looks < (fault.table?.until ?? 0);
  failed ||= now;
  return now;
};

const { readdir, readFile } = fs;
fs.readdir = (path, ...rest) => (String(path) === "/proc" && noTable() ? Promise.reject(new Error("no table")) : readdir(path, ...rest));
let filesDone = 0;
const progressFaults = {
  more: () => Promise.resolve(JSON.stringify({ filesTotal: 9999, filesDone: (filesDone += 1), testsEnded: 40, running: [] })),
  lost: (path, ...rest) => (filesSaid ? Promise.reject(new Error("no progress file")) : readFile(path, ...rest)),
};
const progress = progressFaults[fault.progress];
if (progress !== undefined) {
  fs.readFile = (path, ...rest) => (String(path).includes("fx-watch-progress-") ? progress : readFile)(path, ...rest);
}

if (fault.progress === "held") {
  const { rm } = fs;
  fs.rm = async (...args) => {
    await rm(...args);
    while (!signalled) await new Promise((resolve) => setTimeout(resolve, 20));
  };
}

const { execFile } = cp;
const custom = execFile[promisify.custom];
const swap = (file, args, options) => {
  if (file === "/bin/ps" && args.includes("pid=,ppid=,pgid=,lstart=") && noTable()) return ["/usr/bin/false", [], options];
  if (file === "/bin/ps" && args.includes("pid=,command=")) {
    if (fault.facts === "silent") return ["/bin/sleep", ["600"], options];
    if (fault.facts === "after-signal") return ["/bin/sh", ["-c", "while [ ! -e signalled ]; do sleep 0.05; done"], options];
  }
  // The other tools of macOS answer at once then: the facts arrive while the stop still goes on.
  if (fault.facts === "after-signal" && (file === "/usr/sbin/lsof" || file === "/usr/bin/sample")) return ["/usr/bin/true", [], options];
  return [file, args, options];
};
cp.execFile = Object.assign((file, args, ...rest) => execFile(file, args, ...rest), {
  [promisify.custom]: (file, args, options) => custom(...swap(file, args, options)),
});

if (fault.keep !== undefined) {
  const { kill } = process;
  process.kill = (pid, signal) => {
    if (signal !== "SIGKILL" || (fault.keep === "until-signal" && signalled)) return kill.call(process, pid, signal);
    writeFileSync("kept", "");
    return true;
  };
}

if (fault.reader === "away") {
  const writeOut = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => {
    if (chunk !== "") return writeOut(chunk, ...rest);
    writeFileSync("waiting", "");
    setTimeout(() => {
      writeFileSync("read-late", "");
      rest.at(-1)();
    }, 30_000);
    return true;
  };
}

if (fault.drain === "held") {
  const after = globalThis.setTimeout;
  const held = (call, ...rest) => (signalled ? call(...rest) : after(held, 20, call, ...rest));
  globalThis.setTimeout = (call, ms, ...rest) => {
    if (ms !== 200) return after(call, ms, ...rest);
    writeFileSync("draining", "");
    return after(held, 20, call, ...rest);
  };
}
syncBuiltinESMExports();
