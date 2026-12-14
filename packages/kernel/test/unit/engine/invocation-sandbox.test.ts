import { describe, expect, it } from "vitest";
import { buildInvocation, type Invocation } from "../../../src/engine/claude-code.ts";

interface Settings {
  readonly sandbox?: unknown;
  readonly permissions: { readonly allow: string[]; readonly deny: string[] };
}

function settingsOf(args: readonly string[]): Settings {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as Settings;
}

function invocation(env: Readonly<Record<string, string>>): Invocation {
  return buildInvocation({
    bin: "claude",
    playbook: "You write tests.",
    prompt: "Write the tests.",
    workdir: "/w",
    readablePaths: ["/r/node_modules", "/n"],
    tempDir: "/t",
    writablePaths: ["packages/kernel/test/**"],
    readOnlyPaths: ["packages/kernel/src/**"],
    env,
  });
}

describe("REQ-026/S-1 a story agent's invocation is sandboxed", () => {
  it("REQ-026/S-1/AC-1 sandboxes every command and limits Read to the worktree", () => {
    const { args, env } = invocation({ PATH: "/usr/bin" });
    const settings = settingsOf(args);
    expect(settings.sandbox).toStrictEqual({
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      excludedCommands: [],
      enableWeakerNestedSandbox: false,
      enableWeakerNetworkIsolation: false,
      filesystem: { denyRead: ["~/"], allowRead: ["/w", "/r/node_modules", "/n"], allowWrite: ["/w"] },
      network: { allowedDomains: [], strictAllowlist: true, allowUnixSockets: [], allowAllUnixSockets: false, allowLocalBinding: false },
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
