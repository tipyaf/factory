import { describe, expect, it } from "vitest";
import { buildInvocation, type Invocation } from "../../../src/engine/claude-code.ts";

interface Settings {
  readonly sandbox?: unknown;
  readonly permissions: { readonly allow: string[]; readonly deny: string[] };
}

function settingsOf(args: readonly string[]): Settings {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as Settings;
}

function invocation(env: Readonly<Record<string, string>>, hiddenPaths: readonly string[] = []): Invocation {
  return buildInvocation({
    bin: "claude",
    playbook: "You write tests.",
    prompt: "Write the tests.",
    workdir: "/w",
    root: "/r",
    readablePaths: ["/r/node_modules", "/n"],
    hiddenPaths,
    tempDir: "/t",
    writablePaths: ["packages/kernel/test/**"],
    readOnlyPaths: ["packages/kernel/src/**"],
    env,
  });
}

const NETWORK = { allowedDomains: [], strictAllowlist: true, allowUnixSockets: [], allowAllUnixSockets: false, allowLocalBinding: false };

describe("REQ-026/S-1 a story agent's invocation is sandboxed", () => {
  it("REQ-026/S-1/AC-1 sandboxes every command and limits Read to the worktree", () => {
    const { args, env } = invocation({ PATH: "/usr/bin" });
    const settings = settingsOf(args);
    expect(settings.sandbox).toStrictEqual({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      excludedCommands: [],
      enableWeakerNestedSandbox: false,
      enableWeakerNetworkIsolation: false,
      filesystem: { denyRead: ["~/", "/private/var/folders"], allowRead: ["/w", "/r/node_modules", "/n"], allowWrite: ["/w"], denyWrite: ["/r"] },
      network: NETWORK,
    });
    const { allow, deny } = settings.permissions;
    expect(allow).toContain("Bash");
    expect(allow).toContain("Read(//w/**)");
    expect(allow.filter((rule) => ["Read", "Glob", "Grep"].includes(rule))).toEqual([]);
    expect(deny.slice(0, 2)).toEqual(["Bash(gh *)", "Bash(security *)"]);
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(env["GIT_CONFIG_GLOBAL"]).toBe("/dev/null");
    expect(env["XDG_CONFIG_HOME"]).toBe("/t");
  });

  it("REQ-026/S-1/AC-1 the caller's git and configuration variables do not reach the agent", () => {
    const { env } = invocation({ PATH: "/usr/bin", GIT_CONFIG_GLOBAL: "/home/ada/.gitconfig", XDG_CONFIG_HOME: "/home/ada/.config" });
    expect(env["GIT_CONFIG_GLOBAL"]).toBe("/dev/null");
    expect(env["XDG_CONFIG_HOME"]).toBe("/t");
  });
});

interface Filesystem {
  readonly allowWrite?: unknown;
  readonly denyWrite?: readonly string[];
}

describe("REQ-026/S-5 the main checkout and other sessions are out of an agent's reach", () => {
  it("REQ-026/S-5/AC-1 a story agent's policy denies the main checkout and the other sessions' folders", () => {
    const { args, env } = invocation({ PATH: "/usr/bin" }, ["/private/tmp/claude-501/s"]);
    expect(settingsOf(args).sandbox).toStrictEqual({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      excludedCommands: [],
      enableWeakerNestedSandbox: false,
      enableWeakerNetworkIsolation: false,
      filesystem: {
        denyRead: ["~/", "/private/var/folders", "/private/tmp/claude-501/s"],
        allowRead: ["/w", "/r/node_modules", "/n"],
        allowWrite: ["/w"],
        denyWrite: ["/r", "/private/tmp/claude-501/s"],
      },
      network: NETWORK,
    });
    expect(env["CLAUDE_CODE_TMPDIR"]).toBe("/t");
  });

  it("REQ-026/S-5/AC-1 the engine's temporary folder replaces the caller's", () => {
    const { env } = invocation({ PATH: "/usr/bin", CLAUDE_CODE_TMPDIR: "/private/tmp/claude-501" });
    expect(env["CLAUDE_CODE_TMPDIR"]).toBe("/t");
  });

  it("REQ-026/S-5/AC-2 the verifier on the main checkout writes nothing there through Bash", () => {
    const { args } = buildInvocation({
      bin: "claude",
      playbook: "You verify.",
      prompt: "Verify.",
      workdir: "/r",
      root: "/r",
      readablePaths: [],
      hiddenPaths: [],
      tempDir: "/t",
      writablePaths: [".fx/verdict.yaml"],
      readOnlyPaths: [],
    });
    const settings = settingsOf(args) as Settings & { readonly sandbox?: { readonly filesystem?: Filesystem } };
    const filesystem = settings.sandbox?.filesystem;
    expect(filesystem?.allowWrite).toEqual([]);
    expect(filesystem?.denyWrite?.[0]).toBe("/r");
    expect(settings.permissions.allow).toContain("Write(//r/.fx/verdict.yaml)");
    expect(settings.permissions.allow).toContain("Edit(//r/.fx/verdict.yaml)");
  });
});

describe("REQ-026/S-6 an agent's policy protects the worktree's .git", () => {
  it("REQ-026/S-6/AC-1 denies writing the protected paths after the main checkout", () => {
    const input = {
      bin: "claude",
      playbook: "You write tests.",
      prompt: "Write the tests.",
      workdir: "/w",
      root: "/r",
      readablePaths: ["/n"],
      hiddenPaths: [],
      protectedPaths: ["/w/.git"],
      tempDir: "/t",
      writablePaths: ["packages/kernel/test/**"],
      readOnlyPaths: ["packages/kernel/src/**"],
    };
    const { args } = buildInvocation(input);
    const settings = settingsOf(args) as Settings & { readonly sandbox?: { readonly filesystem?: Filesystem } };
    expect(settings.sandbox?.filesystem?.denyWrite).toEqual(["/r", "/w/.git"]);
  });
});
