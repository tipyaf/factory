import { describe, expect, it } from "vitest";
import { agentEnv } from "../../../src/engine/env.ts";

// Hotfix outside the story loop (review proof replay): no AC owns the shared agent environment yet (TST-001).
describe("agent environment", () => {
  it("drops the credentials and keeps every other variable", () => {
    const env = { PATH: "/usr/bin", HOME: "/home/ada", ANTHROPIC_API_KEY: "sk-ant-key", ANTHROPIC_AUTH_TOKEN: "token", EMPTY: undefined };
    expect(agentEnv(env)).toEqual({ PATH: "/usr/bin", HOME: "/home/ada", EMPTY: undefined });
  });

  it("leaves the given environment unchanged", () => {
    const env = { PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-ant-key" };
    agentEnv(env);
    expect(env).toEqual({ PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-ant-key" });
  });

  it("gives an empty environment when none is given", () => {
    expect(agentEnv(undefined)).toEqual({});
  });
});
