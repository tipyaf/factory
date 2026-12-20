import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";

const REGISTRY = { npm_config_registry: "http://registry.invalid/", NPM_CONFIG_REGISTRY: "http://registry.invalid/", pnpm_config_registry: "http://registry.invalid/" };

const BASE: InvocationInput = { bin: "claude", playbook: "You write code.", prompt: "Make it pass.", workdir: "/w", writablePaths: [], readOnlyPaths: [], readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };

describe("REQ-014/S-4 the engine runs on the subscription login", () => {
  it("REQ-014/S-4/AC-1 leaves the credentials out of the engine environment", () => {
    const env = { PATH: "/usr/bin", HOME: "/home/ada", ANTHROPIC_API_KEY: "sk-ant-key", ANTHROPIC_AUTH_TOKEN: "token" };
    const invocation = buildInvocation({ ...BASE, env });
    expect(invocation.env).toEqual({ PATH: "/usr/bin", HOME: "/home/ada", GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: "/t", CLAUDE_CODE_TMPDIR: "/t", FX_AGENT_RUN: "1", ...REGISTRY });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/ada", ANTHROPIC_API_KEY: "sk-ant-key", ANTHROPIC_AUTH_TOKEN: "token" });
  });

  it("REQ-014/S-4/AC-1 gives only the sandbox's variables when none is given", () => {
    expect(buildInvocation(BASE).env).toEqual({ GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: "/t", CLAUDE_CODE_TMPDIR: "/t", FX_AGENT_RUN: "1", ...REGISTRY });
  });
});
