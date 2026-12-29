/** When a process started: with its pid, that names the process. The fake `fx` of service-home.ts loads this file too. */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/** The sandbox of the request check refuses `ps`, which is setuid; this script of the kernel's tests reads the same table there. */
const TABLE = join(import.meta.dirname, "..", "..", "..", "kernel", "test", "support", "process-table.pl");

/** The start of the process under this pid, as `ps` prints it; empty when there is none. */
export function startOf(pid: number): string {
  const options = { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } } as const;
  const asked = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], options);
  if (asked.error === undefined) return asked.stdout.trim();
  if (process.platform !== "darwin") throw asked.error;
  const table = spawnSync("/usr/bin/perl", [TABLE], options);
  if (table.error !== undefined) throw table.error;
  // Each line is the pid, its parent, its group, then its start.
  const fields = table.stdout.split("\n").map((line) => line.trim().split(/ +/)).find(([found]) => found === String(pid));
  return fields?.slice(3).join(" ") ?? "";
}
