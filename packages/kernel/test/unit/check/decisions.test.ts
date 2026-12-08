import { describe, expect, it } from "vitest";
import { classifySources, isUnderGlobs } from "../../../src/check/decisions.ts";
import { readLoopConfig } from "../../../src/story/config.ts";

const COMPONENT = "packages/kernel";
const BUSINESS_LOGIC = ["src/story/**"];
const IO = ["src/loop/**", "src/index.ts"];

describe("classifySources", () => {
  it("REQ-008/S-5/AC-1 reports one FILE_UNCLASSIFIED naming the file matching no glob", () => {
    const changed = [
      "packages/kernel/src/story/a/b.ts",
      "packages/kernel/src/loop/c.ts",
      "packages/kernel/src/index.ts",
      "packages/kernel/src/helpers/d.ts",
      "packages/kernel/playbooks/e.md",
    ];
    const problems = classifySources({ changed, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, io: IO });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("FILE_UNCLASSIFIED");
    expect(problems[0]?.message).toContain("packages/kernel/src/helpers/d.ts");
  });

  it("REQ-008/S-5/AC-1 reports nothing when every source file is decision or I/O", () => {
    const changed = ["packages/kernel/src/story/a/b.ts", "packages/kernel/src/loop/c.ts", "packages/kernel/src/index.ts", "packages/kernel/playbooks/e.md"];
    expect(classifySources({ changed, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, io: IO })).toEqual([]);
  });

  it("REQ-008/S-5/AC-1 matches a glob only under the component folder itself", () => {
    expect(isUnderGlobs("packages/kernel/src/story/a.ts", COMPONENT, BUSINESS_LOGIC)).toBe(true);
    expect(isUnderGlobs("packages/kernel-x/src/story/a.ts", COMPONENT, BUSINESS_LOGIC)).toBe(false);
    expect(isUnderGlobs("other/packages/kernel/src/story/a.ts", COMPONENT, BUSINESS_LOGIC)).toBe(false);
    expect(isUnderGlobs("packages/kernel/src/index.tsx", COMPONENT, IO)).toBe(false);
  });

  it("REQ-008/S-5/AC-2 reports nothing for a component declaring neither list", () => {
    const changed = ["packages/kernel/src/helpers/d.ts"];
    expect(classifySources({ changed, componentPath: COMPONENT, businessLogic: [], io: [] })).toEqual([]);
  });

  it("REQ-008/S-5/AC-2 still checks a component declaring only one of the lists", () => {
    const changed = ["packages/kernel/src/helpers/d.ts"];
    const problems = classifySources({ changed, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, io: [] });
    expect(problems.map((problem) => problem.code)).toEqual(["FILE_UNCLASSIFIED"]);
  });
});

describe("readLoopConfig decision and I/O lists", () => {
  it("REQ-008/S-5/AC-3 reads business_logic and an empty io from project.yaml", () => {
    const text = ["components:", '  kernel: { path: packages/kernel, business_logic: ["src/story/**"] }'].join("\n");
    const kernel = readLoopConfig(text).components["kernel"];
    expect(kernel?.businessLogic).toEqual(["src/story/**"]);
    expect(kernel?.io).toEqual([]);
  });

  it("REQ-008/S-5/AC-3 gives empty lists to a component declaring neither", () => {
    const kernel = readLoopConfig("components:\n  kernel: { path: packages/kernel, io: [src/loop/**] }\n  web: { path: apps/web }").components;
    expect(kernel["kernel"]?.io).toEqual(["src/loop/**"]);
    expect(kernel["web"]?.businessLogic).toEqual([]);
    expect(kernel["web"]?.io).toEqual([]);
  });
});
