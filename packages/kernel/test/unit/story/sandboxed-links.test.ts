import { describe, expect, it } from "vitest";
import { agentLink, runSandboxed } from "../../../src/loop/sandboxed.ts";

const WORKTREE = "/Users/u/r.worktrees/W";
const TEMP = "/private/tmp/fx-cmd-1";

describe("REQ-026/S-3 a sandboxed command never takes a readable path from a folder it writes", () => {
  it("REQ-026/S-3/AC-5 refuses a link chain that enters a written folder and leads out of it", () => {
    expect(agentLink([`${WORKTREE}/node_modules`, "/Users/u/Dev/secret"], [WORKTREE, TEMP])).toBe(`${WORKTREE}/node_modules`);
    expect(agentLink([`${WORKTREE}/node_modules`, `${WORKTREE}/inner`, "/Users/u/Dev/secret"], [WORKTREE, TEMP])).toBe(`${WORKTREE}/node_modules`);
    expect(agentLink(["/Users/u/r/node_modules", `${TEMP}/hop`, "/Users/u/.npmrc"], [WORKTREE, TEMP])).toBe(`${TEMP}/hop`);
    expect(agentLink([WORKTREE, "/Users/u/Dev"], [WORKTREE])).toBe(WORKTREE);
  });

  it("REQ-026/S-3/AC-5 keeps a chain that stays in the written folders, or that never enters them", () => {
    expect(agentLink([`${WORKTREE}/node_modules`, `${WORKTREE}/deps`], [WORKTREE, TEMP])).toBeUndefined();
    expect(agentLink(["/Users/u/r/node_modules", "/Users/u/store/node_modules"], [WORKTREE, TEMP])).toBeUndefined();
    expect(agentLink(["/Users/u/r/node_modules", `${WORKTREE}/deps`], [WORKTREE, TEMP])).toBeUndefined();
    expect(agentLink([`${WORKTREE}-other/node_modules`, "/Users/u/Dev"], [WORKTREE])).toBeUndefined();
    expect(agentLink([], [WORKTREE])).toBeUndefined();
  });

  it("REQ-026/S-3/AC-4 refuses a command without the main checkout as an absolute root, before it starts", async () => {
    const run = runSandboxed as unknown as (line: string, extraArgs: readonly string[], worktree: string, options: { readonly root?: unknown }) => ReturnType<typeof runSandboxed>;
    for (const root of [undefined, "", "relative/root", 3]) {
      const result = await run("sh -c", ["echo started"], "/private/tmp/fx-no-such-worktree", { root });
      expect(result.code, String(root)).toBe(126);
      expect(result.output).toContain("ENGINE_SANDBOX_ROOT_MISSING");
      expect(result.output).not.toContain("started");
    }
  });
});
