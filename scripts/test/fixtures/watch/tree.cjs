/**
 * For watch-run.test.ts: a command that starts a leader in its own session; the leader starts a member that, once the
 * leader is gone, starts one more process and ends. Each step waits for a file of the test, in the folder they run in, and
 * gives up waiting after 30 s.
 */
const { spawn } = require("node:child_process");
const { existsSync, writeFileSync } = require("node:fs");

const role = process.argv[2] ?? "command";
const start = (next, options) => spawn(process.execPath, [__filename, next], { stdio: "ignore", ...options }).unref();
const after = (file, next) => {
  const end = Date.now() + 30_000;
  const timer = setInterval(() => {
    if (!existsSync(file) && Date.now() <= end) return;
    clearInterval(timer);
    next();
  }, 20);
};

if (role === "command") {
  start("leader", { detached: true });
  console.log(process.pid);
  setTimeout(() => {}, 30_000);
} else if (role === "leader") {
  start("member", {});
  after("go-leave", () => process.exit(0));
} else {
  after("go-spawn", () => {
    const left = spawn("sleep", ["30"], { stdio: "ignore" });
    writeFileSync("left.pid", String(left.pid));
    left.unref();
  });
}
