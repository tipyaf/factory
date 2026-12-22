import { describe, expect, it } from "vitest";
import { stopHookCommand } from "../../../src/story/red-check.ts";
import { shellWords } from "../../support/shell-words.ts";

/** A root that `sh` would split, expand and cut if the hook did not quote it. */
const ROOT = "/r oot/it's $(touch pwned); `id` & x";
const NODE = "/opt/a node/bin/node";
const MAIN = "/kernel folder/src/cli/main.ts";

describe("REQ-050/S-1 the kernel's own stop hook command line", () => {
  it("REQ-050/S-1/AC-4 canary: the kernel's hook line quotes a hostile root and refuses a target that is not a story", () => {
    const line = stopHookCommand({ node: NODE, main: MAIN, target: "REQ-010/S-1", root: ROOT });
    expect(typeof line).toBe("string");
    expect(shellWords(String(line))).toEqual([NODE, MAIN, "red-check", "REQ-010/S-1", "--root", ROOT, "--stop-hook"]);

    for (const target of ["REQ-010", "REQ-010/S-1'; touch pwned; '", "REQ-010/S-1 $(id)", "REQ-010/S-1`id`", "../REQ-010/S-1", ""]) {
      expect(stopHookCommand({ node: NODE, main: MAIN, target, root: ROOT }), target).toBeUndefined();
    }
  });
});
