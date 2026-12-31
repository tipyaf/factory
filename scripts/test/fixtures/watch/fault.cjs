/**
 * Loaded into the watcher by watch-run.test.ts (`--import`): it puts the faults named in FX_TEST_FAULT (JSON) in from
 * outside.
 * - `table`: the process table cannot be read: "start" from the start, "file" while the file `no-table` is there, "once"
 *   or "stop" once or always after SIGTERM; `{ from: n }` once n looks are written, `{ until: n }` before that.
 * - `keep`: SIGKILL does nothing.
 * - `facts`: a tool of the facts does not answer ("silent"), or answers once the watcher has SIGTERM ("after-signal").
 * - `progress`: each reading of the progress file says that one more test file has ended.
 */
const cp = require("node:child_process");
const { existsSync, writeFileSync } = require("node:fs");
const fs = require("node:fs/promises");
const { syncBuiltinESMExports } = require("node:module");
const { promisify } = require("node:util");

const fault = JSON.parse(process.env.FX_TEST_FAULT);
let signalled = false;
let failed = false;
let looks = 0;
process.prependListener("SIGTERM", () => {
  signalled = true;
  writeFileSync("signalled", "");
});

const write = process.stderr.write.bind(process.stderr);
process.stderr.write = (chunk, ...rest) => {
  if (/ (?:ADVANCING|STILL|UNKNOWN)\b/.test(String(chunk))) looks += 1;
  return write(chunk, ...rest);
};

const noTable = () => {
  const now =
    fault.table === "start" ||
    (fault.table === "file" && existsSync("no-table")) ||
    (fault.table === "stop" && signalled) ||
    (fault.table === "once" && signalled && !failed) ||
    looks >= (fault.table?.from ?? Infinity) ||
    looks < (fault.table?.until ?? 0);
  failed ||= now;
  return now;
};

const { readdir, readFile } = fs;
fs.readdir = (path, ...rest) => (String(path) === "/proc" && noTable() ? Promise.reject(new Error("no table")) : readdir(path, ...rest));
let filesDone = 0;
if (fault.progress === true) {
  fs.readFile = (path, ...rest) =>
    String(path).includes("fx-watch-progress-")
      ? Promise.resolve(JSON.stringify({ filesTotal: 9999, filesDone: (filesDone += 1), testsEnded: 40, running: [] }))
      : readFile(path, ...rest);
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

if (fault.keep === true) {
  const { kill } = process;
  process.kill = (pid, signal) => (signal === "SIGKILL" ? true : kill.call(process, pid, signal));
}
syncBuiltinESMExports();
