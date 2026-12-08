import { describe, expect, it } from "vitest";
import { agentEnv, proofEnv } from "../../../src/engine/env.ts";

// Hotfix outside the story loop (review proof replay): no AC owns these environments yet (TST-001).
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

describe("proof environment", () => {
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

  it("keeps the allowlisted variables and the locale categories", () => {
    expect(proofEnv(KEPT)).toEqual(KEPT);
  });

  it("drops every other variable, tokens and credentials included", () => {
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

  it("drops a variable without a value", () => {
    expect(proofEnv({ PATH: "/usr/bin", HOME: undefined })).toStrictEqual({ PATH: "/usr/bin" });
  });

  it("leaves the given environment unchanged", () => {
    const env = { PATH: "/usr/bin", GH_TOKEN: "ghp_fake" };
    proofEnv(env);
    expect(env).toEqual({ PATH: "/usr/bin", GH_TOKEN: "ghp_fake" });
  });
});
