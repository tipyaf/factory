/**
 * A fake run for watch-run.test.ts: `node run.cjs <work> <release> [<folder to remove>]`. It writes its pid, does `work`
 * until the file `release` is there, and ends with 7. Once the file `<release>-move` is there, it writes one line. It
 * gives up after 30 s with 9, so that a watcher that fails to stop it makes a test fail and not hang.
 */
const { spawn } = require("node:child_process");
const { existsSync, rmSync, writeFileSync } = require("node:fs");

const [work, release, gone] = process.argv.slice(2);
const end = Date.now() + 30_000;
const over = () => {
  if (existsSync(release) || Date.now() > end) process.exit(Date.now() > end ? 9 : 7);
};

// Removed before the pid is written: the output is a sign, so a report of the run's stillness comes again afterwards.
if (gone !== undefined) rmSync(gone, { recursive: true });
if (work === "progress") {
  writeFileSync(process.env.FX_WATCH_PROGRESS, JSON.stringify({ filesTotal: 9, filesDone: 5, testsEnded: 40, running: ["a.test.ts"] }));
}
console.log(process.pid);
if (work === "spin") for (;;) over();

let round = 0;
let moved = false;
setInterval(() => {
  round += 1;
  if (!moved && existsSync(`${release}-move`)) {
    moved = true;
    console.log("line");
  }
  if (work === "print" || work === "progress") console.log("line");
  // Output, a new process and a burst of CPU, one round in five.
  if (work === "bursts" && round % 5 === 0) {
    console.log("line");
    spawn("true");
    const start = Date.now();
    while (Date.now() - start < 100);
  }
  over();
}, work === "wait" ? 100 : 50);
