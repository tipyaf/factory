import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { availableParallelism, loadavg } from "node:os";
import { MACHINE_MARK } from "../story/machine-turn.ts";
import { memoryShort, type MachineFacts } from "../story/schedule-plan.ts";

const SYSCTL = "/usr/sbin/sysctl";
const SYSCTL_MS = 5_000;

/** The text `memoryShort` judges; undefined when the system does not give it. */
export function memoryText(platform: string): Promise<string | undefined> {
  if (platform !== "darwin") return readFile("/proc/meminfo", "utf8").catch(() => undefined);
  return new Promise((settle) => {
    execFile(SYSCTL, ["-n", "kern.memorystatus_vm_pressure_level"], { encoding: "utf8", timeout: SYSCTL_MS }, (error, stdout) => {
      settle(error === null ? stdout : undefined);
    });
  });
}

/** What the machine says now; nothing is measured, and the result is undefined, for a command marked `FX_MACHINE=skip`. */
export async function readMachineFacts(): Promise<MachineFacts | undefined> {
  if (process.env["FX_MACHINE"] === MACHINE_MARK.FX_MACHINE) return undefined;
  const [load = 0] = loadavg();
  return { load, cores: availableParallelism(), memoryShort: memoryShort(process.platform, await memoryText(process.platform)) };
}
