import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/**
 * Loaded before `fx` (`node --import`) by `tableEnv` of support/signals.ts, only where the sandbox refuses `/bin/ps`: the
 * call that lists all processes runs process-table.pl instead, which reads the real table. Any other call is left alone.
 */

type Start = (file: string, ...rest: unknown[]) => unknown;

const TABLE = fileURLToPath(new URL("process-table.pl", import.meta.url));

function readsTable(file: string, args: unknown): boolean {
  return file === "/bin/ps" && Array.isArray(args) && args.join(" ") === "-axo pid=,ppid=,pgid=,lstart=";
}

function redirected(start: Start): Start {
  return (file, ...rest) => (readsTable(file, rest[0]) ? start("/usr/bin/perl", [TABLE], ...rest.slice(1)) : start(file, ...rest));
}

for (const name of ["execFile", "execFileSync", "spawn", "spawnSync"]) {
  const start = Reflect.get(childProcess, name) as Start;
  const replacement = redirected(start);
  const promised = Reflect.get(start, promisify.custom) as Start | undefined;
  if (promised !== undefined) Object.defineProperty(replacement, promisify.custom, { value: redirected(promised) });
  Reflect.set(childProcess, name, replacement);
}
syncBuiltinESMExports();
