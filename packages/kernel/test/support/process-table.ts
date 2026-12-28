import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/**
 * Loaded before `fx` (`node --import`) by `tableEnv` of support/signals.ts, only where the sandbox refuses `/bin/ps`: the
 * call that lists all processes runs process-table.pl instead, and the one that asks for the group and the command of a
 * pid runs process-command.pl; both read the real processes. Any other call is left alone.
 */

type Start = (file: string, ...rest: unknown[]) => unknown;

const TABLE = fileURLToPath(new URL("process-table.pl", import.meta.url));
const COMMAND = fileURLToPath(new URL("process-command.pl", import.meta.url));

/** The arguments of the perl that answers this call in place of `ps`; undefined for any other call. */
function replacementOf(file: string, args: unknown): string[] | undefined {
  if (file !== "/bin/ps" || !Array.isArray(args)) return undefined;
  const line = args.join(" ");
  if (line === "-axo pid=,ppid=,pgid=,lstart=") return [TABLE];
  const pid = /^-o pgid=,command= -p (\d+)$/.exec(line)?.[1];
  return pid === undefined ? undefined : [COMMAND, pid];
}

function redirected(start: Start): Start {
  return (file, ...rest) => {
    const perl = replacementOf(file, rest[0]);
    return perl === undefined ? start(file, ...rest) : start("/usr/bin/perl", perl, ...rest.slice(1));
  };
}

for (const name of ["execFile", "execFileSync", "spawn", "spawnSync"]) {
  const start = Reflect.get(childProcess, name) as Start;
  const replacement = redirected(start);
  const promised = Reflect.get(start, promisify.custom) as Start | undefined;
  if (promised !== undefined) Object.defineProperty(replacement, promisify.custom, { value: redirected(promised) });
  Reflect.set(childProcess, name, replacement);
}
syncBuiltinESMExports();
