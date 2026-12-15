import { describe, expect, it } from "vitest";
import { installStore, pathProblems } from "../../../src/story/sandbox.ts";

const STORE = "/Users/u/Library/pnpm/store";

const NOT_ABSOLUTE = "it is not absolute";
const ABOVE_HOME = "it is the root, the home folder or a folder above it";
const LIBRARY = "~/Library holds the keychains and every application's data; only ~/Library/pnpm is opened";
const exactOrAbove = (name: string): string => `it is ~/${name} or a folder above it`;
const secrets = (name: string): string => `it is, holds or is inside ~/${name}, a folder of secrets`;

describe("REQ-034/S-3 the pnpm store", () => {
  it("REQ-034/S-3/AC-3 takes the trimmed store only when it and its real path are safe and absolute", () => {
    const cases: readonly (readonly [string, string])[] = [
      [`${STORE}\n`, STORE],
      [`  ${STORE}  `, STORE],
      ["/data/pnpm\n/other", "/data/pnpm"],
      ["", "/data/pnpm"],
      ["   ", "/data/pnpm"],
      ["store/path", "/data/pnpm"],
      ["/Users/u", "/data/pnpm"],
      [STORE, "/Users/u/.ssh/store"],
      [STORE, "/Users/u/Library/Caches/x"],
      ["/data/pnpm", "/data/real-pnpm"],
    ];
    expect(cases.map(([printed, real]) => installStore({ home: "/Users/u", printed, real }))).toEqual([
      STORE,
      STORE,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      "/data/pnpm",
    ]);
  });
});

describe("REQ-034/S-3 the path rules", () => {
  const refused: readonly (readonly [string, string])[] = [
    ["relative/x", NOT_ABSOLUTE],
    ["/", ABOVE_HOME],
    ["/Users/u", ABOVE_HOME],
    ["/Users/u/", ABOVE_HOME],
    ["/Users", ABOVE_HOME],
    ["/Users/u/Library", LIBRARY],
    ["/Users/u/Library/Caches/x", LIBRARY],
    ["/Users/u/.config", exactOrAbove(".config")],
    ["/Users/u/.local", exactOrAbove(".local/share")],
    ["/Users/u/.local/share", exactOrAbove(".local/share")],
    ["/Users/u/.ssh", secrets(".ssh")],
    ["/Users/u/.ssh/id", secrets(".ssh")],
    ["/Users/u/.config/gh/hosts", secrets(".config/gh")],
    ["/Users/u/.config/git", secrets(".config/git")],
  ];
  const opened = ["/Users/u/Library/pnpm/", "/Users/u/Library/pnpm/store", "/Users/u/.config/x", "/Users/u/.local/share/y", "/data/x"];

  it("REQ-034/S-3/AC-4 refuses each unsafe path with its full message, whatever the trailing slashes of the home", () => {
    for (const home of ["/Users/u/", "/Users/u//", "/Users/u"]) {
      const problems = pathProblems({ home, paths: refused.map(([path]) => path) });
      expect(
        problems.map((p) => [p.code, p.message]),
        home,
      ).toEqual(refused.map(([path, why]) => ["ENGINE_SANDBOX_PATH_UNSAFE", `the sandbox must not open ${path}: ${why}`]));
    }
  });

  it("REQ-034/S-3/AC-4 opens the pnpm store, the folders below ~/.config and ~/.local/share, and paths outside the home", () => {
    for (const home of ["/Users/u/", "/Users/u//", "/Users/u"]) {
      expect(pathProblems({ home, paths: opened }), home).toEqual([]);
    }
  });
});
