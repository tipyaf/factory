const WORKERS = "VITEST_MAX_WORKERS";

/**
 * `env` with the number of test workers of one run: above a ceiling of 1, a third of the cores (1 at least), so that the
 * runs side by side share the machine. A value that is set wins. Pure.
 */
export function withTestWorkers(env: Readonly<Record<string, string | undefined>>, ceiling: number, cores: number): Record<string, string | undefined> {
  if (ceiling <= 1 || (env[WORKERS] ?? "") !== "") return { ...env };
  return { ...env, [WORKERS]: String(Math.max(1, Math.floor(cores / 3))) };
}
