/**
 * Variables a proof command may see: what a test or lint command (`pnpm test`, `pnpm exec vitest run`,
 * `pnpm lint`) needs, and nothing that can carry a secret.
 */
const PROOF_VARIABLES = [
  "PATH", // finds sh, node and pnpm
  "HOME", // pnpm's store and config, git's config
  "TMPDIR", // the user's temporary directory on macOS
  "LANG", // locale of tool messages and string ordering
  "TERM", // terminal type for tools that format their output
  "USER", // the user's name, read by os.userInfo fallbacks and git
  "LOGNAME", // the same, for tools that read it instead of USER
  "SHELL", // the shell pnpm runs scripts with
  "TZ", // time zone of dates in test output
  "CI", // tools switch to non-interactive output, as in CI
  "GIT_CONFIG_GLOBAL", // the sandbox's git configuration, kept by proof commands run inside it
  "XDG_CONFIG_HOME", // where git and pnpm look for their user configuration
  "VITEST_MAX_WORKERS", // the test workers: the person's value, or the kernel's share of the cores
];

const WORKERS = "VITEST_MAX_WORKERS";

/**
 * `env` with the number of test workers of one run: above a ceiling of 1, a third of the cores (1 at least), so that the
 * runs side by side share the machine. A value that is set wins. Pure.
 */
export function withTestWorkers(env: Readonly<Record<string, string | undefined>>, ceiling: number, cores: number): Record<string, string | undefined> {
  if (ceiling <= 1 || (env[WORKERS] ?? "") !== "") return { ...env };
  return { ...env, [WORKERS]: String(Math.max(1, Math.floor(cores / 3))) };
}

/** Locale categories (`LC_ALL`, `LC_CTYPE`…), kept with LANG. */
const LOCALE_PREFIX = "LC_";

/** The environment a reviewer's proof command runs with: only the allowlisted variables of `env`. Pure. */
export function proofEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && (PROOF_VARIABLES.includes(name) || name.startsWith(LOCALE_PREFIX))) kept[name] = value;
  }
  return kept;
}

/** The agent's own additions to the proof variables: where the engine finds its login, and the factory's settings. */
const AGENT_VARIABLES = ["CLAUDE_CONFIG_DIR"];
const FACTORY_PREFIX = "FX_";

/** A registry name that never resolves (`.invalid`, RFC 6761): a download fails by name instead of waiting for a timeout. */
export const REGISTRY_BLOCKED = "http://registry.invalid/";

/** pnpm reads `npm_config_*` and `pnpm_config_*` case-insensitively, scoped registries (`npm_config_@scope:registry`) included. */
const REGISTRY_VARIABLE = /^p?npm_config_(@[^:]+:)?registry$/i;

/** `env` with every registry variable of the package managers set to the blocked registry, over any value in `env`. Pure. */
export function withBlockedRegistry(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !REGISTRY_VARIABLE.test(name)));
  return { ...kept, npm_config_registry: REGISTRY_BLOCKED, NPM_CONFIG_REGISTRY: REGISTRY_BLOCKED, pnpm_config_registry: REGISTRY_BLOCKED };
}

/** The environment the Claude Code process of an agent runs with: only the allowlisted variables of `env`, and the blocked registry, never `FX_ACTOR`. Pure. */
export function agentEnv(env: Readonly<Record<string, string | undefined>> | undefined): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env ?? {})) {
    if (value === undefined || name === "FX_ACTOR") continue;
    if (PROOF_VARIABLES.includes(name) || AGENT_VARIABLES.includes(name) || name.startsWith(LOCALE_PREFIX) || name.startsWith(FACTORY_PREFIX)) kept[name] = value;
  }
  return withBlockedRegistry(kept) as Record<string, string>;
}

function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder.replace(/\/+$/, "")}/`);
}

/**
 * The `PATH` an agent run sees: the entries inside the home folder that the sandbox hides go last, since a program
 * lookup that meets a denied folder fails with `EPERM` instead of going on to the next entry. Pure.
 */
export function sandboxPath(pathVariable: string, home: string | undefined, readablePaths: readonly string[]): string {
  if (home === undefined || home === "") return pathVariable;
  const entries = pathVariable.split(":");
  const hidden = (entry: string): boolean => isInside(entry, home) && !readablePaths.some((folder) => isInside(entry, folder));
  return [...entries.filter((entry) => !hidden(entry)), ...entries.filter(hidden)].join(":");
}
