import { join } from "node:path";

/**
 * The reporters of a test run. Under scripts/watch-run.ts, which names a file in FX_WATCH_PROGRESS, a second one writes
 * there how far the run is; every other run is as before.
 */
export function watchReporters(root: string): string[] {
  return process.env["FX_WATCH_PROGRESS"] === undefined ? ["verbose"] : ["verbose", join(root, "scripts/watch-reporter.ts")];
}
