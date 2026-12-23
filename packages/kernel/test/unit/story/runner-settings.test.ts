import { describe, expect, it } from "vitest";
import { readRunnerSettings } from "../../../src/story/runner-settings.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
}

function project(...lines: readonly string[]): string {
  return ["format: 1", "project:", "  id: demo", ...lines, ""].join("\n");
}

/** The settings by name (a later story adds fields) and the problem codes of a project text. */
function read(text: string): { readonly timeMs: number; readonly outputBytes: number; readonly codes: readonly string[] } {
  const { settings, problems } = readRunnerSettings(text);
  return { timeMs: settings.timeMs, outputBytes: settings.outputBytes, codes: problems.map((item: Problem) => item.code) };
}

describe("REQ-061/S-1 the runner block", () => {
  it("REQ-061/S-1/AC-1 gives the defaults without a runner block and the values of a valid one", () => {
    const defaults = { timeMs: 2_700_000, outputBytes: 20_971_520, codes: [] };
    for (const text of [project(), project("runner:"), ""]) expect(read(text), text).toEqual(defaults);
    expect(read(project("runner:", "  time_minutes: 0.5", "  output_mb: 1"))).toEqual({ timeMs: 30_000, outputBytes: 1_048_576, codes: [] });
  });

  it("REQ-061/S-1/AC-1 refuses a wrong block, key or value by name, and a text that is not a project", () => {
    const wrong: readonly (readonly [readonly string[], string])[] = [
      [["runner: 3"], "runner"],
      [["runner:", "  time_minute: 1"], "time_minute"],
      [["runner:", "  time_minutes: 0"], "time_minutes"],
      [["runner:", "  time_minutes: 1441"], "time_minutes"],
      [["runner:", "  time_minutes: .nan"], "time_minutes"],
      [["runner:", '  output_mb: "20"'], "output_mb"],
      [["runner:", "  output_mb: 101"], "output_mb"],
    ];
    for (const [lines, name] of wrong) {
      const { problems } = readRunnerSettings(project(...lines));
      expect(problems.map((item: Problem) => item.code), lines.join("\n")).toEqual(["RUNNER_CONFIG_INVALID"]);
      expect(problems[0]?.message).toContain(name);
    }
    for (const text of ["runner: [1, 2\nproject: }", "- runner\n- 3\n"]) {
      const codes = new Set(read(text).codes);
      expect([...codes], text).toEqual(["PROJECT_INVALID"]);
    }
  });

  it("REQ-061/S-1/AC-1 accepts the highest values and rounds down to a whole number, 1 at least", () => {
    expect(read(project("runner:", "  time_minutes: 1440", "  output_mb: 100"))).toEqual({ timeMs: 86_400_000, outputBytes: 104_857_600, codes: [] });
    expect(read(project("runner:", "  time_minutes: 0.00004", "  output_mb: 0.001"))).toEqual({ timeMs: 2, outputBytes: 1048, codes: [] });
    expect(read(project("runner:", "  time_minutes: 0.00001", "  output_mb: 0.0000001"))).toEqual({ timeMs: 1, outputBytes: 1, codes: [] });
  });
});

const readRunners = readRunnerSettings as unknown as (text: string) => {
  readonly settings: { readonly runners: Readonly<Record<string, string>> };
  readonly problems: readonly Problem[];
};

describe("REQ-061/S-2 the runner of an agent", () => {
  it("REQ-061/S-2/AC-1 gives container to the agent that asks for it, and direct is the way of the others", () => {
    const none: readonly string[] = [
      project(),
      project("agents:"),
      project("agents:", "  developer:"),
      project("agents:", "  developer: { model: opus@latest, effort: high, cache_ttl: 5m }"),
      project("agents:", "  developer: { runner: direct }"),
    ];
    for (const text of none) {
      const { settings, problems } = readRunners(text);
      expect(problems, text).toEqual([]);
      expect(settings.runners["developer"] ?? "direct", text).toBe("direct");
    }
    const { settings, problems } = readRunners(project("agents:", "  developer: { model: opus@latest, runner: container }"));
    expect(problems).toEqual([]);
    expect(settings.runners["developer"]).toBe("container");
    expect(settings.runners["reviewer"] ?? "direct").toBe("direct");
  });

  it("REQ-061/S-2/AC-1 canary: refuses a misspelt value, key or agent by name, and a verifier in a container", () => {
    const wrong: readonly (readonly [readonly string[], readonly string[]])[] = [
      [["agents:", "  developer: { runner: podman }"], ["developer", "runner"]],
      [["agents:", "  developer: { runer: container }"], ["developer", "runer"]],
      [["agents:", "  develper: { runner: container }"], ["develper", "runner"]],
      [["agents:", "  developer: container"], ["developer"]],
      [["agents: container"], ["agents"]],
    ];
    for (const [lines, names] of wrong) {
      const { problems } = readRunners(project(...lines));
      expect(problems.map((item) => item.code), lines.join("\n")).toEqual(["AGENT_RUNNER_INVALID"]);
      for (const name of names) expect(problems[0]?.message).toContain(name);
    }
    const { problems } = readRunners(project("agents:", "  verifier: { runner: container }"));
    expect(problems.map((item) => item.code)).toEqual(["AGENT_RUNNER_VERIFIER"]);
    expect(problems[0]?.message).toContain("main checkout");
    // A tagged collection is refused or read as the map it holds: it never leaves the agent direct without a word.
    const tagged: readonly string[] = [
      project("agents:", "  developer: !!omap [ runner: container ]"),
      project("agents: !!omap [ developer: { runner: container } ]"),
      project("agents:", "  developer: !!set { runner, container }"),
    ];
    const silentlyDirect = tagged.filter((text) => {
      const result = readRunners(text);
      return result.problems.length === 0 && result.settings.runners["developer"] !== "container";
    });
    expect(silentlyDirect).toEqual([]);
  });
});

/** The container settings of a `runner` block, with the problem codes and the first message. */
function container(...lines: readonly string[]): { readonly container: unknown; readonly codes: readonly string[]; readonly message: string } {
  const { settings, problems } = readRunnerSettings(project("runner:", ...lines));
  return { container: settings.container, codes: problems.map((item: Problem) => item.code), message: problems[0]?.message ?? "" };
}

describe("REQ-061/S-3 the limits of a container", () => {
  it("REQ-061/S-3/AC-1 reads the five keys, gives the defaults and refuses a value out of its bounds by name", () => {
    const whole = container("  memory_mb: 2048", "  cpus: 1.5", "  processes: 256", "  worktree_mb: 512", "  max_containers: 3");
    expect(whole.codes).toEqual([]);
    expect(whole.container).toEqual({ memoryBytes: 2_147_483_648, cpus: 1.5, processes: 256, worktreeBytes: 536_870_912, maxRuns: 3 });

    const empty = container();
    expect(empty.codes).toEqual([]);
    expect(empty.container).toEqual({ memoryBytes: 4_831_838_208, cpus: 2, processes: 512, worktreeBytes: 1_073_741_824, maxRuns: 2 });

    expect(container("  cpus: 0.01", "  max_containers: 16").codes).toEqual([]);
    const wrong: readonly (readonly [string, string])[] = [
      ["max_containers", "17"],
      ["max_containers", "1.5"],
      ["processes", "1.5"],
      ["memory_mb", "0"],
      ["memory_mb", "1.5"],
      ["cpus", "0.009"],
      ["worktree_mb", "0"],
    ];
    for (const [key, value] of wrong) {
      const refused = container(`  ${key}: ${value}`);
      expect(refused.codes, `${key}: ${value}`).toEqual(["RUNNER_CONFIG_INVALID"]);
      expect(refused.message).toContain(key);
    }
  });
});

/** The `egress` of the settings of a `runner` block, with the problem codes. */
function egress(...lines: readonly string[]): { readonly settings: unknown; readonly codes: readonly string[] } {
  const { settings, problems } = readRunnerSettings(project("runner:", ...lines));
  return { settings, codes: problems.map((item: Problem) => item.code) };
}

/** A host of `length` characters, in labels of 50 at most. */
function longHost(length: number): string {
  return `${"a".repeat(49)}.`.repeat(5).concat("b".repeat(length - 250));
}

describe("REQ-061/S-4 the allowlist of the container", () => {
  it("REQ-061/S-4/AC-1 reads each pair of the list, and an absent or empty list is empty with no problem", () => {
    const lists: readonly (readonly [readonly string[], readonly unknown[]])[] = [
      [['  egress: ["api.anthropic.com:443"]'], [{ host: "api.anthropic.com", port: 443 }]],
      [[], []],
      [["  egress: []"], []],
      [['  egress: ["a-1.b2:1", "1.a:65535"]'], [{ host: "a-1.b2", port: 1 }, { host: "1.a", port: 65_535 }]],
      [[`  egress: ["${longHost(253)}:443"]`], [{ host: longHost(253), port: 443 }]],
    ];
    for (const [lines, pairs] of lists) {
      const { settings, codes } = egress(...lines);
      expect(codes, lines.join("\n")).toEqual([]);
      expect(settings, lines.join("\n")).toHaveProperty("egress", pairs);
    }
  });

  it("REQ-061/S-4/AC-1 canary: refuses every other form of a pair, and a value that is not a list", () => {
    // The control: the same block with a good pair is accepted.
    expect(egress('  egress: ["api.anthropic.com:443"]').codes).toEqual([]);
    const texts = [
      "API.anthropic.com:443",
      "api.anthropic.com.:443",
      "localhost:443",
      "1.2.3.4:443",
      "api.123:443",
      `${longHost(254)}:443`,
      "api.anthropic.com:0",
      "api.anthropic.com:65536",
      "api.anthropic.com:0443",
      "user@api.anthropic.com:443",
      "api.anthropic.com",
      "api..com:443",
      "*.anthropic.com:443",
      "https://api.anthropic.com:443",
      " api.anthropic.com:443",
      "api.anthropic.com:443\n",
      "",
    ];
    const values = [...texts.map((text) => JSON.stringify([text])), '["api.anthropic.com:443", "localhost:443"]', '"api.anthropic.com:443"', "{ host: api.anthropic.com, port: 443 }", "[443]", "3"];
    for (const value of values) expect(egress(`  egress: ${value}`).codes, value).toEqual(["RUNNER_CONFIG_INVALID"]);
  });
});
