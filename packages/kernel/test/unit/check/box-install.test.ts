import { describe, expect, it } from "vitest";
import { BRIDGE_SCRIPT, installArgv, installSandbox, registryProxyDecision } from "../../../src/check/box-install.ts";

const BRIDGE =
  '/usr/bin/socat TCP-LISTEN:3128,bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/factory-box/registry.sock & i=0; until /usr/bin/socat -u /dev/null TCP:127.0.0.1:3128 2>/dev/null; do i=$((i+1)); if [ "$i" -ge 50 ]; then exit 126; fi; /usr/bin/sleep 0.1; done; exec "$0" "$@"';
const HOME = "/var/lib/factory-ci";
const A = `${HOME}/work/${"a".repeat(40)}`;
const SECRETS = "/etc/factory-box/secrets";

interface Input {
  readonly pnpm: string;
  readonly work: string;
  readonly store: string;
  readonly home: string;
  readonly socket: string;
}

const INPUT: Input = { pnpm: "/usr/local/bin/pnpm", work: A, store: `${A}.store`, home: HOME, socket: `${A}.proxy/registry.sock` };

/** The rule's argv for `input`, with `hidden` covered by a tmpfs each. */
function expectedArgv(input: Input, hidden: readonly string[]): string[] {
  return [
    "/usr/bin/bwrap",
    "--die-with-parent", "--new-session", "--unshare-all", "--cap-drop", "ALL",
    "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc",
    "--tmpfs", input.home, "--tmpfs", "/tmp", "--tmpfs", "/var/tmp", "--tmpfs", "/run",
    ...hidden.flatMap((path) => ["--tmpfs", path]),
    "--ro-bind", input.socket, "/run/factory-box/registry.sock",
    "--bind", input.work, input.work, "--bind", input.store, input.store, "--chdir", input.work,
    "--", "/bin/sh", "-c", BRIDGE,
    input.pnpm, "install", "--frozen-lockfile", "--ignore-scripts",
    "--config.manage-package-manager-versions=false", "--config.package-import-method=copy",
    "--registry=https://registry.npmjs.org/", `--store-dir=${input.store}`,
  ];
}

type Result = Record<string, unknown>;

/** The problems as code and message only. */
function plain(result: unknown): readonly { readonly code: string; readonly message: string }[] {
  const problems = ((result as Result)["problems"] ?? []) as readonly { readonly code: string; readonly message: string }[];
  return problems.map((problem) => ({ code: problem.code, message: problem.message }));
}

describe("registryProxyDecision", () => {
  it("REQ-048/S-4/AC-1 allows CONNECT to registry.npmjs.org:443", () => {
    expect(registryProxyDecision("CONNECT", "registry.npmjs.org:443")).toBe("allow");
  });

  it("REQ-048/S-4/AC-1 refuses another host, port, form or method", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["CONNECT", "example.com:443"],
      ["CONNECT", "registry.npmjs.org:80"],
      ["CONNECT", "registry.npmjs.org.evil.example:443"],
      ["CONNECT", "REGISTRY.NPMJS.ORG:443"],
      ["CONNECT", "104.16.1.34:443"],
      ["CONNECT", "[::1]:443"],
      ["GET", "http://registry.npmjs.org/"],
      ["connect", "registry.npmjs.org:443"],
      ["CONNECT", "registry.npmjs.org.:443"],
      ["CONNECT", "registry.npmjs.org:0443"],
      ["CONNECT", "registry.npmjs.org"],
      ["CONNECT", "user@registry.npmjs.org:443"],
    ];
    for (const [method, authority] of cases) {
      expect(registryProxyDecision(method, authority), `${method} ${authority}`).toBe("refuse");
    }
  });
});

describe("installSandbox", () => {
  it("REQ-048/S-4/AC-3 gives the exact argv and env on linux, and only a platform problem on darwin", () => {
    expect(BRIDGE_SCRIPT).toBe(BRIDGE);
    const result = installSandbox(INPUT, "linux") as Result;
    expect(result["problems"]).toBeUndefined();
    const argv = result["argv"] as string[];
    expect(argv).toEqual(expectedArgv(INPUT, [SECRETS]));
    expect(argv).toContain("--unshare-all");
    expect(argv.indexOf("ALL")).toBe(argv.indexOf("--cap-drop") + 1);
    expect(argv).not.toContain("--share-net");
    expect(argv).not.toContain("--setenv");
    expect(argv).not.toContain("--clearenv");
    const bridge = argv[argv.indexOf("-c") + 1] ?? "";
    expect(bridge).toBe(BRIDGE);
    expect(bridge.match(/\/usr\/bin\/socat/g)).toHaveLength(2);
    expect(bridge.match(/socat/g)).toHaveLength(2);
    const env = result["env"] as Record<string, string>;
    expect(env).toEqual({
      HOME,
      PATH: "/usr/local/bin:/usr/bin:/bin",
      HTTPS_PROXY: "http://127.0.0.1:3128",
      HTTP_PROXY: "http://127.0.0.1:3128",
    });
    expect(Object.keys(env)).toEqual(["HOME", "PATH", "HTTPS_PROXY", "HTTP_PROXY"]);

    const darwin = installSandbox(INPUT, "darwin") as Result;
    expect(plain(darwin)).toEqual([{ code: "BOX_INSTALL_PLATFORM", message: "the install sandbox needs Linux" }]);
    expect(darwin["argv"]).toBeUndefined();
    expect(darwin["env"]).toBeUndefined();
  });

  it("REQ-048/S-4/AC-3 refuses each unsafe field with one problem and no argv", () => {
    const cases: readonly (readonly [Partial<Input>, string])[] = [
      [{ pnpm: "pnpm" }, "pnpm"],
      [{ work: `${HOME}/work/../x` }, "work"],
      [{ store: `${SECRETS}/s` }, "store"],
      [{ work: "/etc/factory-box" }, "work"],
      [{ pnpm: `${HOME}/bin/pnpm` }, "pnpm"],
      [{ socket: "/" }, "socket"],
      [{ home: "var/lib" }, "home"],
      [{ pnpm: `${A}/pnpm` }, "pnpm"],
      [{ work: HOME, store: "/srv/s" }, "work"],
      [{ store: `${A}/s` }, "store"],
    ];
    for (const [change, field] of cases) {
      const result = installSandbox({ ...INPUT, ...change }, "linux") as Result;
      expect(plain(result), JSON.stringify(change)).toEqual([{ code: "BOX_INSTALL_INVALID", message: `${field} is not valid` }]);
      expect(result["argv"], JSON.stringify(change)).toBeUndefined();
      expect(result["env"], JSON.stringify(change)).toBeUndefined();
    }
  });

  it("REQ-048/S-4/AC-3 installArgv hides the given paths and refuses a work inside one", () => {
    const result = installArgv(INPUT, ["/srv/h"]) as Result;
    expect(result["problems"]).toBeUndefined();
    expect(result["argv"]).toEqual(expectedArgv(INPUT, ["/srv/h"]));
    expect(result["argv"]).not.toContain(SECRETS);

    const inside = installArgv({ ...INPUT, work: "/srv/h/w" }, ["/srv/h"]) as Result;
    expect(plain(inside)).toEqual([{ code: "BOX_INSTALL_INVALID", message: "work is not valid" }]);
    expect(inside["argv"]).toBeUndefined();
  });
});
