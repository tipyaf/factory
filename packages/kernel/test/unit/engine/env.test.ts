import { describe, expect, it } from "vitest";
import { agentEnv, proofEnv } from "../../../src/engine/env.ts";

const REGISTRY = { npm_config_registry: "http://registry.invalid/", NPM_CONFIG_REGISTRY: "http://registry.invalid/", pnpm_config_registry: "http://registry.invalid/" };

describe("agent environment", () => {
  it("REQ-024/S-6/AC-1 drops the credentials and the variables without a value", () => {
    const env = { PATH: "/usr/bin", HOME: "/home/ada", ANTHROPIC_API_KEY: "sk-ant-key", ANTHROPIC_AUTH_TOKEN: "token", EMPTY: undefined };
    expect(agentEnv(env)).toStrictEqual({ PATH: "/usr/bin", HOME: "/home/ada", ...REGISTRY });
  });

  it("REQ-024/S-6/AC-2 leaves the given environment unchanged", () => {
    const env = { PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-ant-key" };
    agentEnv(env);
    expect(env).toEqual({ PATH: "/usr/bin", ANTHROPIC_API_KEY: "sk-ant-key" });
  });

  it("REQ-024/S-6/AC-3 gives an empty environment when none is given", () => {
    expect(agentEnv(undefined)).toStrictEqual({
      npm_config_registry: "http://registry.invalid/",
      NPM_CONFIG_REGISTRY: "http://registry.invalid/",
      pnpm_config_registry: "http://registry.invalid/",
    });
  });
});

describe("REQ-015/S-6 agents receive an allowlisted environment", () => {
  it("REQ-015/S-6/AC-1 keeps only the allowlisted variables with their values", () => {
    const env = {
      PATH: "/usr/bin",
      HOME: "/home/ada",
      LC_ALL: "en_US.UTF-8",
      CLAUDE_CONFIG_DIR: "/home/ada/.claude-work",
      FX_FAKE_CLAUDE: "/tmp/scenario.json",
      GH_TOKEN: "ghp_fake",
      AWS_SECRET_ACCESS_KEY: "aws",
      ANTHROPIC_API_KEY: "sk-ant-key",
      ANTHROPIC_BASE_URL: "https://proxy.example",
      NODE_OPTIONS: "--require ./hook.js",
      EMPTY: undefined,
    };
    expect(agentEnv(env)).toStrictEqual({
      PATH: "/usr/bin",
      HOME: "/home/ada",
      LC_ALL: "en_US.UTF-8",
      CLAUDE_CONFIG_DIR: "/home/ada/.claude-work",
      FX_FAKE_CLAUDE: "/tmp/scenario.json",
      ...REGISTRY,
    });
  });

  it("REQ-015/S-6/AC-1 keeps every allowlisted name and drops its look-alikes", () => {
    const kept = {
      PATH: "/usr/bin",
      HOME: "/home/ada",
      TMPDIR: "/tmp/ada",
      LANG: "en_US.UTF-8",
      TERM: "xterm",
      USER: "ada",
      LOGNAME: "ada",
      SHELL: "/bin/zsh",
      TZ: "Europe/Paris",
      CI: "true",
      LC_CTYPE: "UTF-8",
      CLAUDE_CONFIG_DIR: "/home/ada/.claude",
      FX_CLAUDE_BIN: "/opt/claude",
      FX_FAKE_CLAUDE: "/tmp/scenario.json",
    };
    const env = {
      ...kept,
      XLC_ALL: "x",
      lc_all: "x",
      XFX_CLAUDE_BIN: "x",
      fx_claude_bin: "x",
      CLAUDE_CONFIG_DIR_OLD: "x",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth",
      ANTHROPIC_AUTH_TOKEN: "token",
      path: "/lower",
    };
    expect(agentEnv(env)).toStrictEqual({ ...kept, ...REGISTRY });
  });
});

describe("REQ-056/S-5 an agent run has no actor", () => {
  it("REQ-056/S-5/AC-1 drops FX_ACTOR and keeps PATH and the other FX_ variables", () => {
    const env = { PATH: "/usr/bin", FX_ACTOR: "user", FX_CLAUDE_BIN: "/opt/claude", FX_ACTOR_NOTE: "kept" };
    expect(agentEnv(env)).toStrictEqual({ PATH: "/usr/bin", FX_CLAUDE_BIN: "/opt/claude", FX_ACTOR_NOTE: "kept", ...REGISTRY });
  });
});

describe("REQ-026/S-1 proof commands keep the sandbox's variables", () => {
  it("REQ-026/S-1/AC-11 keeps GIT_CONFIG_GLOBAL and XDG_CONFIG_HOME, and still drops a token", () => {
    const env = { PATH: "/usr/bin", GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: "/t", GH_TOKEN: "x" };
    expect(proofEnv(env)).toStrictEqual({ PATH: "/usr/bin", GIT_CONFIG_GLOBAL: "/dev/null", XDG_CONFIG_HOME: "/t" });
  });
});

describe("REQ-017/S-2 proof replays run in a clean environment", () => {
  const KEPT = {
    PATH: "/usr/bin",
    HOME: "/home/ada",
    TMPDIR: "/tmp/ada",
    LANG: "en_US.UTF-8",
    TERM: "xterm",
    USER: "ada",
    LOGNAME: "ada",
    SHELL: "/bin/zsh",
    TZ: "Europe/Paris",
    CI: "true",
    LC_ALL: "en_US.UTF-8",
    LC_CTYPE: "UTF-8",
  };

  it("REQ-017/S-2/AC-1 keeps the allowlisted variables and the locale categories", () => {
    expect(proofEnv(KEPT)).toEqual(KEPT);
  });

  it("REQ-017/S-2/AC-2 drops every other variable, tokens and credentials included", () => {
    const env = {
      ...KEPT,
      GH_TOKEN: "ghp_fake",
      GITHUB_TOKEN: "ghs_fake",
      AWS_SECRET_ACCESS_KEY: "aws",
      NPM_TOKEN: "npm",
      ANTHROPIC_API_KEY: "sk-ant-key",
      ANTHROPIC_AUTH_TOKEN: "token",
      NODE_OPTIONS: "--require ./hook.js",
      XLC_ALL: "x",
      path: "/lower",
    };
    expect(proofEnv(env)).toEqual(KEPT);
  });

  it("REQ-017/S-2/AC-2 drops a variable without a value", () => {
    expect(proofEnv({ PATH: "/usr/bin", HOME: undefined })).toStrictEqual({ PATH: "/usr/bin" });
  });

  it("REQ-017/S-2/AC-2 leaves the given environment unchanged", () => {
    const env = { PATH: "/usr/bin", GH_TOKEN: "ghp_fake" };
    proofEnv(env);
    expect(env).toEqual({ PATH: "/usr/bin", GH_TOKEN: "ghp_fake" });
  });
});
