import { existsSync } from "node:fs";
import { realPorts } from "../../src/loop/schedule-ports.ts";
import { runSchedule } from "../../src/loop/schedule-run.ts";
import { scheduleExit } from "../../src/story/schedule-stop.ts";

/**
 * A scheduler in a process of its own, for a test that kills it or makes it fail (REQ-074/S-3): the loop of
 * `fx schedule run` in the working folder, with the real ports.
 * `node scheduler-process.ts <script of the children> [loop|timer <file>]`: once the file exists, the loop throws, or a timer
 * outside of the loop does.
 */

const [script = "", place, fault = ""] = process.argv.slice(2);
const real = realPorts({ execPath: process.execPath, script });

function failNow(at: string): void {
  if (place === at && existsSync(fault)) throw new Error(`the ${at} broke`);
}

if (place === "timer") setInterval(failNow, 50, "timer").unref();
const ports = {
  ...real,
  sleep: async (ms: number): Promise<void> => {
    failNow("loop");
    await real.sleep(ms);
  },
};
const result = await runSchedule(process.cwd(), { openPr: false, wait: false, maxStarts: 20 }, ports, (line) => {
  process.stdout.write(`${line}\n`);
});
process.exitCode = scheduleExit(result);
