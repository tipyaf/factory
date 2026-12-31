import childProcess from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { pathToFileURL } from "node:url";

/**
 * REQ-081/S-2: loaded with `node --import` into an `fx` command, it adds each program that the command spawns, with its
 * arguments, as a line to the file named by `SPAWN_LOG`. What these programs start themselves is not noted.
 */

/** The environment that makes an `fx` command note its programs in `log`. */
export function spawnLogEnv(log: string): Record<string, string> {
  return { NODE_OPTIONS: `--import=${pathToFileURL(import.meta.filename).href}`, SPAWN_LOG: log };
}

const log = process.env["SPAWN_LOG"];
if (log !== undefined) {
  childProcess.spawn = new Proxy(childProcess.spawn, {
    apply: (spawn, self, args: Parameters<typeof childProcess.spawn>) => {
      appendFileSync(log, `${JSON.stringify([args[0], args[1]])}\n`);
      return Reflect.apply(spawn, self, args);
    },
  });
  syncBuiltinESMExports();
}
