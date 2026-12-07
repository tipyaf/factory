import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";

const BASE: InvocationInput = { bin: "claude", playbook: "You write code.", prompt: "Make it pass.", workdir: "/w", writablePaths: [], readOnlyPaths: [] };

describe("REQ-014/S-4 the engine runs on the subscription login", () => {
  it("REQ-014/S-4/AC-1 leaves the credentials out of the engine environment", () => {
    const env = { PATH: "/usr/bin", HOME: "/home/ada", ANTHROPIC_API_KEY: "sk-ant-key", ANTHROPIC_AUTH_TOKEN: "token" };
    const invocation = buildInvocation({ ...BASE, env });
    expect(invocation.env).toEqual({ PATH: "/usr/bin", HOME: "/home/ada" });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/ada", ANTHROPIC_API_KEY: "sk-ant-key", ANTHROPIC_AUTH_TOKEN: "token" });
  });

  it("REQ-014/S-4/AC-1 gives an empty environment when none is given", () => {
    expect(buildInvocation(BASE).env).toEqual({});
  });
});
