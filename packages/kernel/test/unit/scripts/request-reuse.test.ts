import { describe, expect, it } from "vitest";
import { recordProblem, reducedRun, sameCodePath, uncoveredTest } from "../../../../../scripts/request-reuse.ts";
import { requestCheckRecord } from "../../../src/story/request.ts";

const CHECKED = "2".repeat(40);
const CHECKS = [{ name: "unit tests", ok: true }, { name: "integration tests", ok: true }];

describe("the code of a request check", () => {
  it.each([".factory/state/steps.jsonl", ".factory/state/gates.jsonl", ".factory/requests/REQ-9/checklists/acceptance.yaml"])("stays the same when %s changes", (path) => {
    expect(sameCodePath(path, "REQ-9")).toBe(true);
  });

  it.each([
    "scripts/preflight.ts",
    ".factory/project.yaml",
    ".factory/state/run.sh",
    ".factory/state/sub/x.jsonl",
    ".factory/requests/REQ-9/stories/S-1.md",
    ".factory/requests/REQ-9/checklists/build-S-1.yaml",
    ".factory/requests/REQ-8/checklists/acceptance.yaml",
  ])("changes with %s", (path) => {
    expect(sameCodePath(path, "REQ-9")).toBe(false);
  });
});

describe("the record of a request check", () => {
  const record = { result: "pass", platform: "darwin", checks: CHECKS };

  it("counts when it passed on macOS with both kinds of tests", () => {
    expect(recordProblem(record, 1)).toBeUndefined();
    expect(recordProblem({ ...record, checks: [...CHECKS, ...CHECKS] }, 2)).toBeUndefined();
  });

  it("does not count when a component has a kind of tests that did not run", () => {
    expect(recordProblem(record, 2)).toBe("it ran unit tests for 1 of 2 components");
    expect(recordProblem({ ...record, checks: [...CHECKS, { name: "unit tests", ok: true }] }, 2)).toBe("it ran integration tests for 1 of 2 components");
  });

  it.each([
    ["that failed", { ...record, result: "fail" }],
    ["made on Linux", { ...record, platform: "linux" }],
    ["that does not say where it ran", { result: "pass", checks: CHECKS }],
    ["with a failed check under a pass", { ...record, checks: [...CHECKS, { name: "coverage", ok: false }] }],
    ["with an unreadable check", { ...record, checks: [...CHECKS, null] }],
    ["of the install alone", { ...record, checks: [{ name: "install", ok: true }] }],
    ["without checks", { result: "pass", platform: "darwin" }],
  ])("does not count one %s", (_name, value) => {
    expect(recordProblem(value, 1)).toBeDefined();
  });

  it("holds the system it ran on only when it is given", () => {
    const input = { at: "2026-12-24T10:00:00Z", level: "L1", request: "REQ-9", head: CHECKED, checks: CHECKS };
    expect(requestCheckRecord({ ...input, platform: "darwin" }).platform).toBe("darwin");
    expect(requestCheckRecord(input)).not.toHaveProperty("platform");
  });
});

describe("the files left to run", () => {
  const integration = [
    "packages/core/test/integration/host/serve.test.ts",
    "packages/kernel/test/integration/host/a.test.ts",
    "packages/kernel/test/integration/host/toolchain/b.test.ts",
    "packages/kernel/test/integration/story/c.test.ts",
    "packages/third/test/integration/host/f.test.ts",
    "scripts/test/integration/d.test.ts",
    "scripts/test/integration/host/g.test.ts",
  ];
  const scriptUnit = ["scripts/test/unit/e.test.ts"];

  const include = ["packages/kernel/test/integration/story/c.test.ts", "packages/*/test/integration/host/*.test.ts", "scripts/test/integration/host/*.test.ts"];

  it("are the host tests and the tests of the scripts, each once, on macOS those that the macOS config includes", () => {
    expect(reducedRun(integration, scriptUnit, include)).toEqual({
      unit: scriptUnit,
      macos: [
        "packages/core/test/integration/host/serve.test.ts",
        "packages/kernel/test/integration/host/a.test.ts",
        "packages/third/test/integration/host/f.test.ts",
        "scripts/test/integration/host/g.test.ts",
      ],
      linux: ["packages/kernel/test/integration/host/toolchain/b.test.ts", "scripts/test/integration/d.test.ts"],
    });
  });

  it("are not known, a full run, when a list is empty", () => {
    expect(reducedRun(integration, [], include)).toBeUndefined();
    expect(reducedRun(integration, scriptUnit, [])).toBeUndefined();
    expect(reducedRun(["packages/kernel/test/integration/story/c.test.ts"], scriptUnit, include)).toBeUndefined();
  });
});

describe("the tests a request check runs", () => {
  const components = ["packages/kernel"];

  it.each(["packages/kernel/test/unit/a.test.ts", "packages/other/test/integration/host/a.test.ts", "scripts/test/unit/a.test.ts"])("leave nothing uncovered with %s", (file) => {
    expect(uncoveredTest([file], components)).toBeUndefined();
  });

  it.each(["packages/other/test/unit/a.test.ts", "packages/kernel/test/a.test.ts", "packages/kernel-two/test/integration/a.test.ts"])("do not cover %s", (file) => {
    expect(uncoveredTest([file], components)).toBe(file);
  });
});
