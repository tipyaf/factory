import { describe, expect, it } from "vitest";
import { riskFileChoice, riskRecordProblem, runsProjectCode } from "../../../src/check/box-guard.ts";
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
  clean: { bare: "allowed", first: all("allowed", ["--apply"]) },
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
  review: { bare: "guarded", first: all("guarded", ["prepare", "lint", "check"]) },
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

describe("riskFileChoice", () => {
  const inside = { envFile: "/tmp/r/risk.json", realParent: "/tmp/r", realTempRoot: "/tmp" };

  it("REQ-058/S-3/AC-1 reads the named file, with a note, when its folder is the temp root or below it", () => {
    const accepted = [inside, { ...inside, realParent: "/tmp" }, { ...inside, realTempRoot: "/tmp/" }];
    for (const input of accepted) {
      expect(riskFileChoice(input), JSON.stringify(input)).toEqual({ file: "/tmp/r/risk.json", note: true });
    }
  });

  it("REQ-058/S-3/AC-1 keeps the default record, without a note, for a missing input or a folder elsewhere", () => {
    const refused = [
      { ...inside, envFile: undefined },
      { ...inside, envFile: "" },
      { ...inside, realParent: undefined },
      { ...inside, realTempRoot: undefined },
      { ...inside, realParent: "/home/u" },
      { ...inside, realParent: "/tmp-x" },
    ];
    for (const input of refused) {
      expect(riskFileChoice(input), JSON.stringify(input)).toEqual({ file: undefined, note: false });
    }
  });
});

describe("riskRecordProblem", () => {
  const valid = { kind: "file", uid: 501, currentUid: 501, mode: 0o100600, text: '{"format":1,"accepted_at":"2026-12-23T10:00:00Z"}' } as const;

  it("REQ-058/S-3/AC-2 accepts a regular file of the user that only the user can write", () => {
    expect(riskRecordProblem(valid)).toBeUndefined();
    expect(riskRecordProblem({ ...valid, mode: 0o100644 })).toBeUndefined();
  });

  it("REQ-058/S-3/AC-2 refuses another kind, then another user, then a group or other write bit", () => {
    expect(riskRecordProblem({ ...valid, kind: "other", uid: 502, mode: 0o100666 })).toBe("the record is not a regular file");
    expect(riskRecordProblem({ ...valid, uid: 502, mode: 0o100666 })).toBe("the record belongs to another user");
    expect(riskRecordProblem({ ...valid, mode: 0o100620 })).toBe("the record can be written by its group or others");
    expect(riskRecordProblem({ ...valid, mode: 0o100602 })).toBe("the record can be written by its group or others");
  });

  it("REQ-058/S-3/AC-3 refuses a text that is not a JSON object with format 1 and an acceptance date", () => {
    const refused: readonly (readonly [text: string, problem: string])[] = [
      ["{", "the record is not JSON"],
      ["null", "the record is not a JSON object"],
      ["[]", "the record is not a JSON object"],
      ["7", "the record is not a JSON object"],
      ['{"format":2,"accepted_at":"x"}', "the record format is not 1"],
      ['{"format":"1","accepted_at":"x"}', "the record format is not 1"],
      ['{"accepted_at":"x"}', "the record format is not 1"],
      ['{"format":1}', "the record has no accepted_at"],
      ['{"format":1,"accepted_at":5}', "the record has no accepted_at"],
    ];
    for (const [text, problem] of refused) expect(riskRecordProblem({ ...valid, text }), text).toBe(problem);
  });
});
