import { describe, expect, it } from "vitest";
import { runsProjectCode } from "../../../src/check/box-guard.ts";
import { defaultRegistry } from "../../../src/cli/commands.ts";

type Class = "guarded" | "allowed";

interface Classified {
  /** The class of the command with no argument. */
  readonly bare: Class;
  /** The class of each known first argument. */
  readonly first: Readonly<Record<string, Class>>;
}

function all(cls: Class, names: readonly string[]): Record<string, Class> {
  return Object.fromEntries(names.map((name) => [name, cls]));
}

/** Every command of the registry, with its known first arguments, as the rule of REQ-051/S-4 classes them. */
const TABLE: Readonly<Record<string, Classified>> = {
  check: { bare: "allowed", first: all("allowed", ["coverage", "impacted", "debt"]) },
  context: { bare: "allowed", first: all("allowed", ["report", "tune"]) },
  inbox: { bare: "allowed", first: {} },
  question: { bare: "allowed", first: {} },
  level: { bare: "allowed", first: {} },
  plan: { bare: "allowed", first: all("allowed", ["check", "render"]) },
  runs: { bare: "allowed", first: {} },
  status: { bare: "allowed", first: all("allowed", ["check"]) },
  box: { bare: "allowed", first: all("allowed", ["status", "shell", "reach", "up", "upgrade", "ci", "accept-risk"]) },
  gate: {
    bare: "guarded",
    first: { ...all("allowed", ["status", "override"]), ...all("guarded", ["design", "breakdown", "architecture", "specs", "build", "acceptance"]) },
  },
  story: {
    bare: "guarded",
    first: { ...all("allowed", ["status", "retry", "restart", "correct"]), ...all("guarded", ["start", "red", "green", "land", "arbitrate", "review", "fix", "run"]) },
  },
  spec: { bare: "guarded", first: { ...all("allowed", ["check"]), ...all("guarded", ["breakdown", "architect", "write", "amend"]) } },
  design: { bare: "guarded", first: { ...all("allowed", ["validate"]), ...all("guarded", ["REQ-010"]) } },
  schedule: { bare: "guarded", first: { ...all("allowed", ["status", "plan", "hold", "resume", "stop"]), ...all("guarded", ["run"]) } },
  request: { bare: "guarded", first: all("guarded", ["run", "check", "fix", "accept", "pr"]) },
  state: { bare: "guarded", first: all("guarded", ["sync"]) },
  "red-check": { bare: "guarded", first: all("guarded", ["REQ-010/S-1"]) },
};

function classOf(line: string): Class {
  const [name = "", ...args] = line.split(" ");
  return runsProjectCode(name, args) ? "guarded" : "allowed";
}

function tableLines(): [string, Class][] {
  const lines: [string, Class][] = [];
  for (const [name, entry] of Object.entries(TABLE)) {
    lines.push([name, entry.bare]);
    for (const [first, cls] of Object.entries(entry.first)) lines.push([`${name} ${first} REQ-010/S-1`, cls]);
  }
  return lines;
}

describe("runsProjectCode", () => {
  it("REQ-051/S-4/AC-1 gives every line of the table its class", () => {
    const lines = tableLines();
    expect(lines.map(([line]) => line)).toEqual(
      expect.arrayContaining(["gate design REQ-010/S-1", "gate acceptance REQ-010/S-1", "spec amend REQ-010/S-1", "request pr REQ-010/S-1", "state sync REQ-010/S-1", "red-check"]),
    );
    const wrong = lines.filter(([line, cls]) => classOf(line) !== cls).map(([line, cls]) => `${line}: expected ${cls}`);
    expect(wrong).toEqual([]);
  });

  it("REQ-051/S-4/AC-1 every command of the registry is in the table", () => {
    const names = defaultRegistry()
      .list()
      .map((command) => command.name);
    expect(names).toEqual(expect.arrayContaining(["story", "request", "gate", "box", "red-check"]));
    expect(names.filter((name) => !(name in TABLE))).toEqual([]);
  });

  it("REQ-051/S-4/AC-1 fails closed: an unknown command, an unknown subcommand and a bare gate are guarded, box up is allowed", () => {
    expect(runsProjectCode("zzz", [])).toBe(true);
    expect(runsProjectCode("story", ["zzz", "REQ-010/S-1"])).toBe(true);
    expect(runsProjectCode("gate", [])).toBe(true);
    expect(runsProjectCode("box", ["up"])).toBe(false);
  });
});
