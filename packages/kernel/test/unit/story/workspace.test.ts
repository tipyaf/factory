import { describe, expect, it } from "vitest";
import { readLoopConfig } from "../../../src/story/config.ts";
import type { StepRecord } from "../../../src/story/steps.ts";
import { startProblems, storyNames } from "../../../src/story/workspace.ts";

const T = "REQ-010/S-2";

function landed(target: string, step: StepRecord["step"] = "landed"): StepRecord {
  return { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step };
}

const DEFAULTS = { level: "unknown", mainBranch: "main", maxGreenRuns: 3, components: {} };

describe("REQ-004/S-1 story workspace decisions", () => {
  it("REQ-004/S-1/AC-1 names the branches and worktree, and reads the loop settings", () => {
    expect(storyNames("REQ-010/S-1", "/work/projects/demo")).toEqual({
      request: "REQ-010",
      story: "S-1",
      integrationBranch: "fx/REQ-010/integration",
      storyBranch: "fx/REQ-010/S-1",
      worktree: "/work/projects/demo.worktrees/REQ-010-S-1",
    });
    const text = [
      "project:",
      "  autonomy_level: L2",
      "  repositories:",
      "    - { url: x, main_branch: trunk }",
      "    - { url: y, main_branch: other }",
      "components:",
      "  kernel: { path: packages/kernel, stack_profile: profiles/node-ts.yaml }",
      "  web: { path: apps/web, stack_profile: 3 }",
      "  broken: { stack_profile: profiles/node-ts.yaml }",
      "  scalar: packages/scalar",
      "story_loop: { max_green_runs: 5 }",
    ].join("\n");
    expect(readLoopConfig(text)).toEqual({
      level: "L2",
      mainBranch: "trunk",
      maxGreenRuns: 5,
      components: {
        kernel: { path: "packages/kernel", profile: "profiles/node-ts.yaml", businessLogic: [], io: [] },
        web: { path: "apps/web", businessLogic: [], io: [] },
      },
    });
    for (const broken of ["a: [", "- a", "", "project: 3\ncomponents: []\nstory_loop: 1"]) expect(readLoopConfig(broken), broken).toEqual(DEFAULTS);
    for (const level of ["L5", "L0x", "xL1", "3", "[L1]"]) expect(readLoopConfig(`project: { autonomy_level: ${level} }`).level, level).toBe("unknown");
    expect(readLoopConfig("project: { autonomy_level: L4 }").level).toBe("L4");
    expect(readLoopConfig("project: { repositories: [{ main_branch: '' }] }").mainBranch).toBe("main");
    expect(readLoopConfig("project: { repositories: { main_branch: dev } }").mainBranch).toBe("main");
    expect(readLoopConfig("project: { repositories: [{ main_branch: 7 }] }").mainBranch).toBe("main");
  });

  it("REQ-004/S-1/AC-2 a story without a passing specs gate cannot start", () => {
    expect(startProblems({ target: T, specsPassed: false, dependsOn: [], steps: [] })).toEqual([
      { code: "GATE_NOT_PASSED", message: "REQ-010/S-2 has no passing specs gate", line: 1 },
    ]);
    expect(startProblems({ target: T, specsPassed: true, dependsOn: [], steps: [] })).toEqual([]);
  });

  it("REQ-004/S-1/AC-3 every dependency must have landed", () => {
    const steps = [landed("REQ-009/S-3"), landed("REQ-010/S-1", "green"), landed("REQ-010/S-4")];
    expect(startProblems({ target: T, specsPassed: false, dependsOn: ["REQ-010/S-1", "REQ-009/S-3"], steps }).map((item) => [item.code, item.message])).toEqual([
      ["GATE_NOT_PASSED", "REQ-010/S-2 has no passing specs gate"],
      ["DEPENDENCY_NOT_LANDED", "REQ-010/S-2 depends on REQ-010/S-1, which has not landed"],
    ]);
    expect(startProblems({ target: T, specsPassed: true, dependsOn: ["REQ-009/S-3"], steps })).toEqual([]);
  });
});
