import { describe, expect, it } from "vitest";
import { engineEnv } from "../../../src/compare/engine-env.ts";

describe("engineEnv", () => {
  it("REQ-013/S-4/AC-1 keeps PATH and drops both API credentials without changing the given environment", () => {
    const env: Record<string, string | undefined> = {
      ANTHROPIC_API_KEY: "sk-ant-REQ-010-fixture",
      ANTHROPIC_AUTH_TOKEN: "token-REQ-010-fixture",
      PATH: "/usr/local/bin:/usr/bin",
    };
    const result = engineEnv(env);
    expect(result["PATH"]).toBe("/usr/local/bin:/usr/bin");
    expect(Object.keys(result)).not.toContain("ANTHROPIC_API_KEY");
    expect(Object.keys(result)).not.toContain("ANTHROPIC_AUTH_TOKEN");
    expect(env).toEqual({
      ANTHROPIC_API_KEY: "sk-ant-REQ-010-fixture",
      ANTHROPIC_AUTH_TOKEN: "token-REQ-010-fixture",
      PATH: "/usr/local/bin:/usr/bin",
    });
  });

  it("REQ-013/S-4/AC-1 returns a copy, not the given environment, when no credential is present", () => {
    const env: Record<string, string | undefined> = { PATH: "/usr/bin", HOME: "/home/someone" };
    const result = engineEnv(env);
    expect(result).toEqual({ PATH: "/usr/bin", HOME: "/home/someone" });
    expect(result).not.toBe(env);
  });
});
