import { resolve } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { versionAtLeastMinimum } from "../story/sandbox.ts";

/** The file that marks a factory box: written by the box recipe, root-owned. */
export const BOX_MARKER = "/etc/factory-box/box";

const LABELS = ["recipe version", "recipe started", "firewall", "bwrap", "userns (bwrap)", "sudo for dev"] as const;

export type BoxFacts = Readonly<Record<string, string>>;

export interface MarkerFacts {
  readonly type: "file" | "link" | "dir" | "other";
  readonly uid: number;
  readonly mode: number;
}

/** True only on linux, for a regular file owned by root that group and others cannot write. */
export function boxMarkerValid(facts: MarkerFacts | null, platform: string): boolean {
  return platform === "linux" && facts !== null && facts.type === "file" && facts.uid === 0 && (facts.mode & 0o022) === 0;
}

/** The six labels of `box-status.sh` read from its text: `<label>:<value>` split at the first colon; the first line of a label wins. */
export function parseBoxStatus(text: string): BoxFacts {
  const facts: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const label = line.slice(0, colon).trim();
    if (!(LABELS as readonly string[]).includes(label) || label in facts) continue;
    facts[label] = line.slice(colon + 1).trim();
  }
  return facts;
}

/** The repository's recipe version: the one `RECIPE_VERSION=<digits>` line of `versions.env`. */
export function recipeVersion(text: string): { readonly version: number } | { readonly problems: Problem[] } {
  const found = text.split("\n").filter((line) => /^RECIPE_VERSION=\d+\s*$/.test(line));
  const only = found.length === 1 ? found[0] : undefined;
  if (only === undefined) return { problems: [problem("BOX_VERSIONS_INVALID", "box/versions.env must have exactly one RECIPE_VERSION=<digits> line", 1)] };
  return { version: Number(only.slice("RECIPE_VERSION=".length)) };
}

function versionOf(value: string | undefined): number | null {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
}

/** The recipe version the box reports: a number, or null for `none` or an unreadable value. */
export function boxRecipe(facts: BoxFacts): number | null {
  return versionOf(facts["recipe version"]);
}

/** What the box says of its recipe against the repository's. A recipe that started and did not finish counts: it may have changed the box. */
function recipeProblem(facts: BoxFacts, repository: number): Problem | null {
  const box = boxRecipe(facts);
  const started = versionOf(facts["recipe started"]);
  if (box !== null && box > repository) return problem("BOX_AHEAD", `the box is at recipe ${String(box)}, ahead of the repository's ${String(repository)}: update the repository`, 1);
  if (started !== null && started > repository) {
    return problem("BOX_AHEAD", `recipe ${String(started)} started in the box and did not finish, ahead of the repository's ${String(repository)}: update the repository`, 1);
  }
  if (box === null || box < repository) return problem("BOX_BEHIND", `the box is at recipe ${box === null ? "none" : String(box)}, behind the repository's ${String(repository)}: run fx box upgrade`, 1);
  return null;
}

/** The problems of a box, in order, given what its status said and the repository's recipe version. */
export function boxStatusProblems(facts: BoxFacts, repository: number): Problem[] {
  const readable = [facts["recipe version"], facts["recipe started"]].every((value) => value === "none" || versionOf(value) !== null);
  if (LABELS.some((label) => facts[label] === undefined) || !readable) {
    return [problem("BOX_STATUS_UNREADABLE", "the box status lacks a label or has a recipe version that is neither digits nor none: run fx box up from an up-to-date checkout", 1)];
  }
  const recipe = recipeProblem(facts, repository);
  const found: Problem[] = recipe === null ? [] : [recipe];
  if (facts["firewall"] !== "active") found.push(problem("BOX_FIREWALL", "the box firewall is not active", 1));
  if (!versionAtLeastMinimum(facts["bwrap"] ?? null)) found.push(problem("BOX_BWRAP_OLD", "bwrap in the box is missing, unreadable or older than 0.12.0", 1));
  if (facts["userns (bwrap)"] !== "ok") found.push(problem("BOX_USERNS", "bwrap cannot create a user namespace in the box", 1));
  if (facts["sudo for dev"] !== "no") found.push(problem("BOX_SUDO", "the box user can use sudo", 1));
  return found;
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** The refusals of every host subcommand, in order, one problem at most. */
export function boxHostRefusals(input: { readonly env: Readonly<Record<string, string | undefined>>; readonly platform: string; readonly insideBox: boolean }): Problem[] {
  const { env, platform, insideBox } = input;
  if (env["FX_AGENT_RUN"] !== undefined) return [problem("BOX_AGENT_RUN", "fx box host commands do not run inside an agent run", 1)];
  if (insideBox) return [problem("BOX_INSIDE_BOX", "fx box host commands run on the host, not inside the box", 1)];
  if (platform !== "darwin" && platform !== "linux") return [problem("BOX_PLATFORM", `fx box host commands run on darwin or linux, not ${platform}`, 1)];
  const name = env["FACTORY_BOX_NAME"];
  if (name !== undefined && !NAME.test(name)) return [problem("BOX_NAME_INVALID", "FACTORY_BOX_NAME must match ^[A-Za-z0-9][A-Za-z0-9_.-]*$", 1)];
  return [];
}

const ALLOWED = new Set(["HOME", "PATH", "USER", "LOGNAME", "TERM", "LANG", "TMPDIR", "SSH_AUTH_SOCK", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"]);
const ALLOWED_PREFIXES = ["LC_", "LIMA_", "FACTORY_BOX_"];

/** The environment of a script: the allowlist only, a PATH without empty or relative entries, an absolute FACTORY_BOX_REACH. */
export function boxScriptEnv(env: Readonly<Record<string, string | undefined>>, cwd: string): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (ALLOWED.has(name) || ALLOWED_PREFIXES.some((prefix) => name.startsWith(prefix))) clean[name] = value;
  }
  const absolute = (clean["PATH"] ?? "").split(":").filter((entry) => entry.startsWith("/")).join(":");
  clean["PATH"] = absolute === "" ? "/usr/bin:/bin" : absolute;
  if (clean["FACTORY_BOX_REACH"] !== undefined && clean["FACTORY_BOX_REACH"] !== "") clean["FACTORY_BOX_REACH"] = resolve(cwd, clean["FACTORY_BOX_REACH"]);
  return clean;
}

const UP_FLAGS = new Set(["--with-ollama", "--with-openrouter", "--forward-agent", "--new-inbox-key"]);

/** The arguments to pass to `box-up.sh`: the listed options, a relative `--status-token` file made absolute against `cwd`; else a usage problem. */
export function parseUpArgs(args: readonly string[], cwd: string): { readonly args: string[] } | { readonly problems: Problem[] } {
  const passed: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (UP_FLAGS.has(arg)) {
      passed.push(arg);
    } else if (arg === "--status-token") {
      const value = args[index + 1];
      if (value === undefined || value === "" || value.startsWith("--")) return { problems: [problem("BOX_USAGE", "--status-token needs a file or -", 1)] };
      passed.push(arg, value === "-" ? value : resolve(cwd, value));
      index += 1;
    } else {
      return { problems: [problem("BOX_USAGE", `unknown argument ${arg}`, 1)] };
    }
  }
  return { args: passed };
}

const UPGRADE_REFUSED = new Set(["BOX_UNREACHABLE", "BOX_STATUS_UNREADABLE", "BOX_AHEAD"]);

/** What `fx box upgrade` does with the problems of the box status: refuse, say the recipe is applied, or run `box-up.sh`. */
export function upgradeAction(problems: readonly Problem[]): { readonly action: "refuse"; readonly problems: Problem[] } | { readonly action: "applied" | "run" } {
  const refused = problems.filter((item) => UPGRADE_REFUSED.has(item.code));
  if (refused.length > 0) return { action: "refuse", problems: refused };
  return { action: problems.length === 0 ? "applied" : "run" };
}
