import { describe, expect, it } from "vitest";
import { agentEnv } from "../../../src/engine/env.ts";
import * as sandbox from "../../../src/story/sandbox.ts";

type Env = Readonly<Record<string, string | undefined>>;

const { commandEnv } = sandbox as unknown as {
  readonly commandEnv: (base: Env, extra: Env) => Record<string, string | undefined>;
};

const BLOCKED = "http://registry.invalid/";
const INHERITED = { PATH: "/usr/bin", HOME: "/home/ada", npm_config_registry: "https://registry.example/", pnpm_config_registry: "https://registry.example/" };
const EXTRA = { npm_config_registry: "https://registry.example/", pnpm_config_registry: "https://registry.example/", npm_config_store_dir: "/s" };

function registries(env: Env): Record<string, string | undefined> {
  return { npm_config_registry: env["npm_config_registry"], NPM_CONFIG_REGISTRY: env["NPM_CONFIG_REGISTRY"], pnpm_config_registry: env["pnpm_config_registry"] };
}

const ALL_BLOCKED = { npm_config_registry: BLOCKED, NPM_CONFIG_REGISTRY: BLOCKED, pnpm_config_registry: BLOCKED };

describe("the registry points to a blocked name", () => {
  it("REQ-045/S-4/AC-1 agentEnv sets the three registry names to the blocked registry over an inherited registry", () => {
    expect(registries(agentEnv(INHERITED))).toStrictEqual(ALL_BLOCKED);
  });

  it("REQ-045/S-4/AC-1 commandEnv blocks the registry of base and extra and keeps the store", () => {
    const env = commandEnv(INHERITED, EXTRA);
    expect(registries(env)).toStrictEqual(ALL_BLOCKED);
    expect(env["npm_config_store_dir"]).toBe("/s");
  });

  it("REQ-045/S-4/AC-1 canary: an upper-case registry in extra does not get past the block", () => {
    const env = commandEnv({ PATH: "/usr/bin" }, { NPM_CONFIG_REGISTRY: "https://registry.example/" });
    expect(registries(env)).toStrictEqual(ALL_BLOCKED);
  });
});
