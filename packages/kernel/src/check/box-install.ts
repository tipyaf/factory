import path from "node:path";
import type { Problem } from "../spec/read.ts";

/** The recipe's pnpm (`box/install.sh`), never looked up on `PATH`. */
export const BOX_PNPM = "/usr/local/bin/pnpm";

const REGISTRY_AUTHORITY = "registry.npmjs.org:443";
const SECRETS = "/etc/factory-box/secrets";
const PROXY_URL = "http://127.0.0.1:3128";

/** Starts the socat bridge inside the sandbox, waits for it, then replaces itself with the command that follows. */
export const BRIDGE_SCRIPT =
  '/usr/bin/socat TCP-LISTEN:3128,bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/factory-box/registry.sock & i=0; until /usr/bin/socat -u /dev/null TCP:127.0.0.1:3128 2>/dev/null; do i=$((i+1)); if [ "$i" -ge 50 ]; then exit 126; fi; /usr/bin/sleep 0.1; done; exec "$0" "$@"';

export interface InstallInput {
  readonly pnpm: string;
  readonly work: string;
  readonly store: string;
  readonly home: string;
  readonly socket: string;
}

export type InstallSandbox =
  | { readonly argv: string[]; readonly env: Record<string, string> }
  | { readonly problems: Problem[] };

/** Allows only a CONNECT to the registry's own authority. */
export function registryProxyDecision(method: string, authority: string): "allow" | "refuse" {
  return method === "CONNECT" && authority === REGISTRY_AUTHORITY ? "allow" : "refuse";
}

function valid(p: string): boolean {
  return p.startsWith("/") && p !== "/" && !p.endsWith("/") && path.posix.normalize(p) === p;
}

/** `inner` is `outer` or lies under it. */
function within(inner: string, outer: string): boolean {
  return inner === outer || inner.startsWith(`${outer}/`);
}

function touches(a: string, b: string): boolean {
  return within(a, b) || within(b, a);
}

function invalidFields(input: InstallInput, hidden: readonly string[]): string[] {
  const { pnpm, work, store, home, socket } = input;
  const homeOk = valid(home);
  const workOk = valid(work);
  const bad = {
    pnpm: !valid(pnpm) || [home, work, store].some((p) => valid(p) && within(pnpm, p)),
    work: !workOk || hidden.some((h) => touches(work, h)) || (homeOk && within(home, work)),
    store: !valid(store) || hidden.some((h) => touches(store, h)) || (homeOk && within(home, store)) || (workOk && touches(store, work)),
    home: !homeOk,
    socket: !valid(socket) || hidden.some((h) => touches(socket, h)),
  };
  return (Object.keys(bad) as (keyof typeof bad)[]).filter((field) => bad[field]);
}

/** The install sandbox's argv and env, hiding each `hidden` path behind an empty tmpfs. */
export function installArgv(input: InstallInput, hidden: readonly string[]): InstallSandbox {
  const fields = invalidFields(input, hidden);
  if (fields.length > 0) {
    return { problems: fields.map((field) => ({ code: "BOX_INSTALL_INVALID", message: `${field} is not valid`, line: 0 })) };
  }
  const { pnpm, work, store, home, socket } = input;
  const argv = [
    "/usr/bin/bwrap",
    "--die-with-parent", "--new-session", "--unshare-all", "--cap-drop", "ALL",
    "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc",
    "--tmpfs", home, "--tmpfs", "/tmp", "--tmpfs", "/var/tmp", "--tmpfs", "/run",
    ...hidden.flatMap((h) => ["--tmpfs", h]),
    "--ro-bind", socket, "/run/factory-box/registry.sock",
    "--bind", work, work, "--bind", store, store, "--chdir", work,
    "--", "/bin/sh", "-c", BRIDGE_SCRIPT,
    pnpm, "install", "--frozen-lockfile", "--ignore-scripts",
    "--config.manage-package-manager-versions=false", "--config.package-import-method=copy",
    "--registry=https://registry.npmjs.org/", `--store-dir=${store}`,
  ];
  const env = { HOME: home, PATH: `${path.posix.dirname(pnpm)}:/usr/bin:/bin`, HTTPS_PROXY: PROXY_URL, HTTP_PROXY: PROXY_URL };
  return { argv, env };
}

/** The install sandbox of the CI path; it needs Linux. */
export function installSandbox(input: InstallInput, platform: string): InstallSandbox {
  if (platform !== "linux") {
    return { problems: [{ code: "BOX_INSTALL_PLATFORM", message: "the install sandbox needs Linux", line: 0 }] };
  }
  return installArgv(input, [SECRETS]);
}
