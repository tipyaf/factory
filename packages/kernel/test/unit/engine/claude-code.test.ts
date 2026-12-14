import { describe, expect, it } from "vitest";
import { buildInvocation } from "../../../src/engine/claude-code.ts";

const BASE = { bin: "claude", playbook: "You write tests.", prompt: "Write the tests.", workdir: "/w", readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };

function settingsOf(args: readonly string[]): { permissions: { defaultMode: string; allow: string[]; deny: string[] } } {
  const index = args.indexOf("--settings");
  return JSON.parse(args[index + 1] ?? "{}") as { permissions: { defaultMode: string; allow: string[]; deny: string[] } };
}

describe("REQ-004/S-2 the restricted invocation", () => {
  it("REQ-004/S-2/AC-1 only the writable paths can be edited, in print mode with stream-JSON", () => {
    const invocation = buildInvocation({ ...BASE, writablePaths: ["packages/kernel/test/**"], readOnlyPaths: [] });
    expect(invocation.command).toBe("claude");
    expect(invocation.cwd).toBe("/w");
    expect(invocation.stdin).toBe("Write the tests.");
    const { args } = invocation;
    expect(args.slice(0, 4)).toEqual(["-p", "--output-format", "stream-json", "--verbose"]);
    expect(args).toEqual(expect.arrayContaining(["--permission-mode", "dontAsk", "--strict-mcp-config", "--setting-sources", ""]));
    expect(args[args.indexOf("--append-system-prompt") + 1]).toBe("You write tests.");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    const { permissions } = settingsOf(args);
    expect(permissions.defaultMode).toBe("dontAsk");
    expect(permissions.allow.filter((rule) => /^(Edit|Write)/.test(rule))).toEqual(["Edit(//w/packages/kernel/test/**)", "Write(//w/packages/kernel/test/**)"]);
    expect(permissions.allow).toEqual(expect.arrayContaining(["Read(//w/**)", "Bash"]));
    expect(permissions.allow.filter((rule) => ["Read", "Glob", "Grep"].includes(rule))).toEqual([]);
    expect(permissions.deny).toEqual(["Bash(gh *)", "Bash(security *)"]);
  });

  it("REQ-004/S-2/AC-2 read-only paths are denied", () => {
    const invocation = buildInvocation({ ...BASE, writablePaths: ["packages/kernel/src/**"], readOnlyPaths: ["packages/kernel/test/**"] });
    const { permissions } = settingsOf(invocation.args);
    expect(permissions.deny).toEqual(["Bash(gh *)", "Bash(security *)", "Edit(//w/packages/kernel/test/**)", "Write(//w/packages/kernel/test/**)"]);
    expect(permissions.allow.filter((rule) => /^(Edit|Write)/.test(rule))).toEqual(["Edit(//w/packages/kernel/src/**)", "Write(//w/packages/kernel/src/**)"]);
  });
});
