import { describe, expect, it } from "vitest";
import { preflightProves } from "../../../../../scripts/merge.ts";
import { STEP_NAMES } from "../../../../../scripts/preflight-check.ts";
import { recordProblem, reducedRun, sameCodePath, uncoveredTest } from "../../../../../scripts/request-reuse.ts";
import { requestCheckRecord } from "../../../src/story/request.ts";

const SHA = "1".repeat(40);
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
    expect(recordProblem(record)).toBeUndefined();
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
    expect(recordProblem(value)).toBeDefined();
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
    "scripts/test/integration/d.test.ts",
  ];
  const scriptUnit = ["scripts/test/unit/e.test.ts"];

  it("are the host tests and the tests of the scripts, each once", () => {
    expect(reducedRun(integration, scriptUnit, ["packages/kernel/test/integration/story/c.test.ts"])).toEqual({
      unit: scriptUnit,
      macos: ["packages/core/test/integration/host/serve.test.ts", "packages/kernel/test/integration/host/a.test.ts"],
      linux: ["packages/kernel/test/integration/host/toolchain/b.test.ts", "scripts/test/integration/d.test.ts"],
    });
  });

  it("are not known, a full run, when a list is empty", () => {
    expect(reducedRun(integration, [], [])).toBeUndefined();
    expect(reducedRun(["packages/kernel/test/integration/story/c.test.ts"], scriptUnit, [])).toBeUndefined();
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

describe("a preflight that relies on a request check", () => {
  const found = { request: "REQ-9", head: CHECKED };
  const block = (relies: string | undefined, macos = "pass host tests and scripts/test only"): string =>
    [
      "<!-- preflight v1 -->",
      "preflight v1",
      `head ${SHA}`,
      `base ${CHECKED}`,
      "platform darwin",
      ...(relies === undefined ? [] : [`relies ${relies}`]),
      ...STEP_NAMES.map((name) => `step ${name} ${name === "test-macos" ? macos : "pass"}`),
      "result pass",
      "<!-- /preflight -->",
      "",
    ].join("\n");
  const claim = `request-check REQ-9 ${CHECKED}`;

  it("counts when the record was found and is the claimed one", () => {
    expect(preflightProves(block(claim), SHA, found)).toBe(true);
  });

  it("is refused when the record was not found: the claim is not enough", () => {
    expect(preflightProves(block(claim), SHA)).toBe(false);
  });

  it.each([`request-check REQ-8 ${CHECKED}`, `request-check REQ-9 ${SHA}`, "request-check REQ-9"])("is refused when it claims %s", (relies) => {
    expect(preflightProves(block(relies), SHA, found)).toBe(false);
  });

  it("is refused when a shortened run hides that it relies", () => {
    expect(preflightProves(block(undefined), SHA, found)).toBe(false);
  });
});
