import { describe, expect, it } from "vitest";
import {
  DEFAULT_INFRA_DELAYS,
  readAgentSettings,
  readCommitAddresses,
  readCostCaps,
  readGateVerify,
  readLoopConfig,
  readProjectBudget,
  readTestBudget,
  resolveAgentSettings,
  splitPlaybook,
} from "../../../src/story/config.ts";
import { PRIVATE_ADDRESS, PRIVATE_PARTS } from "../../support/private-address.ts";

function loopProject(storyLoop: readonly string[]): string {
  return ["format: 1", "project:", "  id: demo", "story_loop:", ...storyLoop, ""].join("\n");
}

describe("REQ-018/S-7 loop settings of the project file", () => {
  it("REQ-018/S-7/AC-1 reads the verify stages and the test budgets", () => {
    expect(readGateVerify("gates: { verify: [specs, 3, build] }")).toEqual(["specs", "build"]);
    expect(readTestBudget({ max_tests_per_ac: 2 })).toEqual({ max_tests_per_ac: 2 });
    expect(readProjectBudget("tests: { budget: { max_tests_per_ac: 4 } }")).toEqual({ max_tests_per_ac: 4 });
  });

  it("REQ-018/S-7/AC-1 gives nothing for invalid YAML, a missing list or a budget that is not a positive integer", () => {
    expect(readGateVerify("gates: [")).toEqual([]);
    expect(readGateVerify("gates: {}")).toEqual([]);
    for (const value of [0, 1.5, "2", undefined]) {
      expect(readTestBudget(value)).toBeUndefined();
    }
    expect(readProjectBudget("tests: [")).toBeUndefined();
    expect(readProjectBudget("tests: {}")).toBeUndefined();
  });

  it("REQ-018/S-7/AC-2 reads the delays, the flags and the component lists", () => {
    const text = [
      "format: 1",
      "project:",
      "  id: demo",
      "components:",
      '  kernel: { path: packages/kernel, business_logic: ["src/**", 3], io: ["src/io/**"] }',
      "story_loop:",
      "  infra_retry_delays_ms: [0, 500]",
      "  review: true",
      "  diagnose: true",
      "",
    ].join("\n");
    const config = readLoopConfig(text);
    expect(config.infraRetryDelays).toEqual([0, 500]);
    expect(config.review).toBe(true);
    expect(config.diagnose).toBe(true);
    expect(config.components["kernel"]?.path).toBe("packages/kernel");
    expect(config.components["kernel"]?.businessLogic).toEqual(["src/**"]);
    expect(config.components["kernel"]?.io).toEqual(["src/io/**"]);
  });

  it("REQ-018/S-7/AC-2 drops delays and flags that are not exactly valid", () => {
    const projects = [
      loopProject(["  infra_retry_delays_ms: [100, -1]", '  review: "yes"', "  diagnose: 1"]),
      loopProject(["  infra_retry_delays_ms: [1.5]"]),
      loopProject(["  infra_retry_delays_ms: 100"]),
    ];
    for (const text of projects) {
      const config = readLoopConfig(text);
      expect(Object.keys(config)).not.toContain("infraRetryDelays");
      expect(Object.keys(config)).not.toContain("review");
      expect(Object.keys(config)).not.toContain("diagnose");
    }
  });

  it("REQ-018/S-7/AC-2 takes the main branch of the first repository, else main", () => {
    expect(readLoopConfig(["project:", "  id: demo", "  repositories: []", ""].join("\n")).mainBranch).toBe("main");
    expect(readLoopConfig(["project:", "  id: demo", "  repositories: [{ main_branch: trunk }]", ""].join("\n")).mainBranch).toBe("trunk");
    expect(DEFAULT_INFRA_DELAYS).toEqual([1000, 4000, 16000]);
  });

  it("REQ-018/S-7/AC-3 a null cap is absent without a problem, a text cap is refused, invalid YAML gives one problem and no cap", () => {
    const nullCap = readCostCaps("cost_caps: { story: null, request: 40 }");
    expect({ story: nullCap.story, request: nullCap.request, problems: nullCap.problems }).toEqual({ story: null, request: 40, problems: [] });
    const textCap = readCostCaps('cost_caps: { story: "5" }');
    expect(textCap.story).toBeNull();
    expect(textCap.problems.map((item) => item.code)).toEqual(["COST_CAP_INVALID"]);
    expect(textCap.problems[0]?.message).toBe('cost_caps.story must be a number greater than 0, got `"5"`');
    const invalid = readCostCaps("cost_caps: [");
    expect({ story: invalid.story, request: invalid.request }).toEqual({ story: null, request: null });
    expect(invalid.problems.map((item) => item.code)).toEqual(["PROJECT_INVALID"]);
  });

  it("REQ-018/S-7/AC-3 refuses a blank model and an unknown effort, and gives one problem and no setting for invalid YAML", () => {
    const text = [
      "agents:",
      "  developer: { effort: low }",
      '  reviewer: { model: "  " }',
      '  verifier: { model: "" }',
      "  spec-writer: { effort: huge }",
      "",
    ].join("\n");
    const result = readAgentSettings(text);
    expect(result.settings).toEqual({ developer: { effort: "low" }, reviewer: {}, verifier: {}, "spec-writer": {} });
    expect(result.problems.map((item) => item.code)).toEqual(["AGENT_MODEL_INVALID", "AGENT_MODEL_INVALID", "AGENT_EFFORT_INVALID"]);
    expect(result.problems[0]?.message).toContain("reviewer");
    expect(result.problems[1]?.message).toContain("verifier");
    expect(result.problems[2]?.message).toBe("agent `spec-writer`: effort `huge` is not one of low, medium, high, xhigh, max");
    const invalid = readAgentSettings("agents: [");
    expect(invalid.settings).toEqual({});
    expect(invalid.problems.map((item) => item.code)).toEqual(["PROJECT_INVALID"]);
  });

  it("REQ-018/S-7/AC-4 drops only the blank lines that start the body", () => {
    const leading = ["---", "format: 1", "agent: developer", "---", "", "  ", "## Mission", "Do it.", ""].join("\n");
    expect(splitPlaybook(leading).body.startsWith("## Mission")).toBe(true);
    const body = ["## Mission", "Do it.", "", "Then more.", ""].join("\n");
    const plain = ["---", "format: 1", "agent: developer", "---", body].join("\n");
    expect(splitPlaybook(plain).body).toBe(body);
  });

  it("REQ-018/S-7/AC-4 resolves the effort from the header and leaves it out when none is given", () => {
    expect(resolveAgentSettings({ effort: "high" }, { model: "m" })).toEqual({ model: "m", effort: "high" });
    const none = resolveAgentSettings({}, { model: "m" });
    expect(none).toEqual({ model: "m" });
    expect(Object.keys(none)).not.toContain("effort");
  });
});

describe("REQ-065/S-2 the addresses of the commits of the project", () => {
  const project = (...rows: readonly string[]): string => ["format: 1", "project:", "  id: demo", ...rows, ""].join("\n");

  it("REQ-065/S-2/AC-4 no setting gives no check, and no-reply gives the check", () => {
    expect(readCommitAddresses(project())).toEqual({ noReply: false, problems: [] });
    expect(readCommitAddresses(project("  commit_addresses: no-reply"))).toEqual({ noReply: true, problems: [] });
  });

  it("REQ-065/S-2/AC-4 refuses any other value with a message that names the key and shows no address", () => {
    for (const value of ["noreply", "No-Reply", '""', "false", "[no-reply]", PRIVATE_ADDRESS]) {
      const { problems } = readCommitAddresses(project(`  commit_addresses: ${value}`));
      expect(problems, value).toHaveLength(1);
      expect(problems[0]?.code, value).toBe("EMAIL_IDENTITY");
      expect(problems[0]?.message, value).toContain("project.commit_addresses");
      for (const part of PRIVATE_PARTS) expect(problems[0]?.message).not.toContain(part);
    }
  });
});
