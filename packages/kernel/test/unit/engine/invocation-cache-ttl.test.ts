import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";

const BASE: InvocationInput = { bin: "claude", playbook: "You write code.", prompt: "Make it pass.", workdir: "/w", writablePaths: [], readOnlyPaths: [], readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };
const REGISTRY = { npm_config_registry: "http://registry.invalid/", NPM_CONFIG_REGISTRY: "http://registry.invalid/", pnpm_config_registry: "http://registry.invalid/" };
const ENV = { PATH: "/usr/bin", HOME: "/home/ada", FORCE_PROMPT_CACHING_5M: "1" };

describe("REQ-021/S-3 the engine gets the cache TTL variable", () => {
  it("REQ-021/S-3/AC-2 adds the variable of the setting, and neither without it", () => {
    const short = buildInvocation({ ...BASE, env: ENV, cacheTtl: "5m" }).env;
    expect(short["FORCE_PROMPT_CACHING_5M"]).toBe("1");
    expect(short).not.toHaveProperty("ENABLE_PROMPT_CACHING_1H");
    const long = buildInvocation({ ...BASE, env: ENV, cacheTtl: "1h" }).env;
    expect(long["ENABLE_PROMPT_CACHING_1H"]).toBe("1");
    expect(long).not.toHaveProperty("FORCE_PROMPT_CACHING_5M");
    const none = buildInvocation({ ...BASE, env: ENV }).env;
    expect(none).not.toHaveProperty("FORCE_PROMPT_CACHING_5M");
    expect(none).not.toHaveProperty("ENABLE_PROMPT_CACHING_1H");
  });

  it("REQ-021/S-3/AC-2 drops the caller's other TTL variable", () => {
    const env = buildInvocation({ ...BASE, env: { PATH: "/usr/bin", ENABLE_PROMPT_CACHING_1H: "1" }, cacheTtl: "5m" }).env;
    expect(env).toEqual({ PATH: "/usr/bin", FORCE_PROMPT_CACHING_5M: "1", GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: "/t", CLAUDE_CODE_TMPDIR: "/t", FX_AGENT_RUN: "1", ...REGISTRY });
  });
});
