import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";
import { agentEnv } from "../../../src/engine/env.ts";

const BASE: InvocationInput = { bin: "claude", playbook: "You write code.", prompt: "Make it pass.", workdir: "/w", writablePaths: [], readOnlyPaths: [], readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };

describe("REQ-032/S-4 every agent run carries the marker", () => {
  it("REQ-032/S-4/AC-6 a marker set to another value by the caller is overwritten by 1, and the allowlisted variables stay", () => {
    const env = { PATH: "/usr/bin", HOME: "/home/ada", FX_ACTOR: "user", FX_AGENT_RUN: "0" };
    const invocation = buildInvocation({ ...BASE, env });
    expect(invocation.env["FX_AGENT_RUN"]).toBe("1");
    expect(invocation.env).toHaveProperty("PATH");
    const allowed = agentEnv(env);
    for (const [key, value] of Object.entries(allowed)) {
      if (key === "PATH" || key === "FX_AGENT_RUN") continue;
      expect(invocation.env[key], key).toBe(value);
    }
  });

  it("REQ-032/S-4/AC-6 an environment with no marker gets it set to 1", () => {
    expect(buildInvocation({ ...BASE, env: { PATH: "/usr/bin", HOME: "/home/ada" } }).env["FX_AGENT_RUN"]).toBe("1");
  });
});
