import { describe, expect, it } from "vitest";
import { isLinkedEntry, workspaceTarget } from "../../../src/story/dependency-links.ts";

describe("REQ-034/S-3 the dependency links", () => {
  it("REQ-034/S-3/AC-1 links every plain entry and only the tools' kept dot entries", () => {
    const names = ["react", "@types", "typescript", ".bin", ".pnpm", ".modules.yaml", "", ".cache", ".vite", ".modules.yamlx", ".bin2"];
    expect(names.map((name) => [name, isLinkedEntry(name)])).toEqual([
      ["react", true],
      ["@types", true],
      ["typescript", true],
      [".bin", true],
      [".pnpm", true],
      [".modules.yaml", true],
      ["", true],
      [".cache", false],
      [".vite", false],
      [".modules.yamlx", false],
      [".bin2", false],
    ]);
  });

  it("REQ-034/S-3/AC-1 maps a real path strictly inside the root and outside node_modules into the worktree, else null", () => {
    const reals = [
      "/r/packages/a",
      "/r/packages/a/src",
      "/r",
      "/rx/a",
      "/",
      "/other/x",
      "/r/node_modules/p",
      "/r/packages/a/node_modules/p/lib",
      "/r/node_modules_x/p",
      "/r/..x/y",
    ];
    expect(reals.map((real) => [real, workspaceTarget("/r", "/w", real)])).toEqual([
      ["/r/packages/a", "/w/packages/a"],
      ["/r/packages/a/src", "/w/packages/a/src"],
      ["/r", null],
      ["/rx/a", null],
      ["/", null],
      ["/other/x", null],
      ["/r/node_modules/p", null],
      ["/r/packages/a/node_modules/p/lib", null],
      ["/r/node_modules_x/p", "/w/node_modules_x/p"],
      ["/r/..x/y", "/w/..x/y"],
    ]);
  });
});
