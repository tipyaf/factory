import { normalize } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { pathProblems, sandboxProblems } from "../../../src/story/sandbox.ts";

const agentSandboxProblems = sandboxProblems as unknown as (input: { readonly platform: string; readonly sandboxExec: boolean }, use: "agent") => Problem[];

function availability(platform: string, sandboxExec: boolean): Problem[] {
  return agentSandboxProblems({ platform, sandboxExec }, "agent");
}

function unsafe(home: string, paths: readonly string[]): Problem[] {
  return pathProblems({ home, paths });
}

describe("REQ-026/S-1 only macOS with Seatbelt can run an agent", () => {
  it("REQ-026/S-1/AC-2 refuses another platform and a macOS without sandbox-exec", () => {
    const freebsd = availability("freebsd", true);
    expect(freebsd.map((item) => item.code)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(freebsd[0]?.message).toContain("freebsd");
    const noSeatbelt = availability("darwin", false);
    expect(noSeatbelt.map((item) => item.code)).toEqual(["ENGINE_SANDBOX_UNAVAILABLE"]);
    expect(noSeatbelt[0]?.message).toContain("/usr/bin/sandbox-exec");
  });

  it("REQ-026/S-1/AC-2 accepts macOS with sandbox-exec", () => {
    expect(availability("darwin", true)).toEqual([]);
  });
});

describe("REQ-026/S-1 no readable path reopens the home folder", () => {
  const HOME = "/Users/u";
  const UNSAFE = [
    "/Users/u/Library",
    "/Users/u/Library/Application Support/x",
    "/Users/u/Library/Caches/x",
    "/Users/u/Library/pnpmx",
    "/Users/u",
    "/Users",
    "/",
    "/Users/u/.local",
    "/Users/u/.ssh/keys",
    "/Users/u/.config/gh",
    "/Users/u/Dev/../Library",
    "node_modules",
  ];

  it("REQ-026/S-1/AC-3 refuses each unsafe path, naming it", () => {
    for (const path of UNSAFE) {
      const problems = unsafe(HOME, [path]);
      expect(problems.map((item) => item.code), path).toEqual(["ENGINE_SANDBOX_PATH_UNSAFE"]);
      const message = problems[0]?.message ?? "";
      expect([path, normalize(path)].some((name) => message.includes(name)), message).toBe(true);
    }
    expect(unsafe(HOME, UNSAFE).map((item) => item.code)).toEqual(UNSAFE.map(() => "ENGINE_SANDBOX_PATH_UNSAFE"));
  });

  it("REQ-026/S-1/AC-3 allows pnpm's folder, Node.js, Homebrew's pnpm and a checkout's dependencies", () => {
    const safe = ["/Users/u/Library/pnpm", "/Users/u/Library/pnpm/store/v10", "/Users/u/.nvm/versions/node/v26.14.0", "/opt/homebrew/lib/node_modules/pnpm", "/Users/u/Dev/repo/node_modules"];
    expect(unsafe(HOME, safe)).toEqual([]);
  });
});
