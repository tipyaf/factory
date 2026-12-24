import { describe, expect, it } from "vitest";
import { applySastBaseline } from "../../../src/check/sast-baseline.ts";

const BASELINE_FILE = ".factory/security/sast-baseline.yaml";
const RULE_IDS = ["my-rule", "other-rule"];

const KNOWN = { rule: "my-rule", path: "src/a.js", line: 30, endLine: 31, text: "start(one, two);" };
const OTHER = { rule: "other-rule", path: "src/b.js", line: 40, endLine: 40, text: "open(three);" };

const KNOWN_ENTRY = { rule: KNOWN.rule, path: KNOWN.path, text: KNOWN.text, count: 1, reason: "0123456789" };
const OTHER_ENTRY = { rule: OTHER.rule, path: OTHER.path, text: OTHER.text, count: 1, reason: "The value is a constant." };
const STALE_ENTRY = { ...KNOWN_ENTRY, path: "src/gone.js" };

/** A baseline file; JSON is YAML too. */
function baseline(accept: readonly object[], top: object = { format: 1 }): string {
  return JSON.stringify({ ...top, accept });
}

interface Outcome {
  readonly problems: readonly { readonly code: string; readonly message: string; readonly path?: string; readonly line: number }[];
  readonly accepted: number;
}

function apply(findings: readonly (typeof KNOWN)[], baselineText: string | undefined): Outcome {
  return applySastBaseline({ findings, baselineText, ruleIds: RULE_IDS });
}

function codes(problems: readonly { readonly code: string }[]): string[] {
  return problems.map((problem) => problem.code).sort();
}

describe("REQ-062/S-2 the baseline of accepted findings", () => {
  it("REQ-062/S-2/AC-2 accepts the finding of an entry, and reports a new one and an entry that matches nothing", () => {
    const { problems, accepted } = apply([KNOWN, OTHER], baseline([KNOWN_ENTRY, STALE_ENTRY]));
    expect(accepted).toBe(1);
    expect(codes(problems)).toEqual(["SAST_BASELINE_STALE", "SAST_FINDING"]);
    const found = problems.find((problem) => problem.code === "SAST_FINDING");
    expect(found).toMatchObject({ path: OTHER.path, line: OTHER.line });
    expect(found?.message).toContain(OTHER.rule);
    const stale = problems.find((problem) => problem.code === "SAST_BASELINE_STALE");
    expect(`${stale?.path ?? ""} ${stale?.message ?? ""}`).toContain(BASELINE_FILE);
  });

  it.each([
    ["a second copy of the accepted line", { ...KNOWN, line: 50, endLine: 51 }],
    ["a second finding on the accepted line itself", { ...KNOWN }],
  ])("REQ-062/S-2/AC-2 refuses %s", (_name, second) => {
    const { problems, accepted } = apply([KNOWN, OTHER, second], baseline([KNOWN_ENTRY, STALE_ENTRY]));
    expect(accepted).toBe(0);
    expect(codes(problems)).toEqual(["SAST_BASELINE_COUNT", "SAST_BASELINE_STALE", "SAST_FINDING"]);
    const count = problems.find((problem) => problem.code === "SAST_BASELINE_COUNT");
    expect(count?.message).toMatch(/\b1\b/);
    expect(count?.message).toMatch(/\b2\b/);
    expect(`${count?.path ?? ""} ${count?.message ?? ""}`).toContain(BASELINE_FILE);
  });

  it("REQ-062/S-2/AC-2 accepts nothing without a baseline", () => {
    const { problems, accepted } = apply([KNOWN, KNOWN, OTHER], undefined);
    expect(accepted).toBe(0);
    expect(codes(problems)).toEqual(["SAST_FINDING", "SAST_FINDING", "SAST_FINDING"]);
  });

  it("REQ-062/S-2/AC-3 accepts nothing from a malformed file, not even its good entry", () => {
    // The same file, well formed, accepts both: the shortest reason has 10 characters.
    expect(apply([KNOWN, OTHER], baseline([OTHER_ENTRY, KNOWN_ENTRY]))).toEqual({ problems: [], accepted: 2 });

    const malformed: Readonly<Record<string, string>> = {
      "format 2": baseline([OTHER_ENTRY, KNOWN_ENTRY], { format: 2 }),
      "an extra key in an entry": baseline([OTHER_ENTRY, { ...KNOWN_ENTRY, until: "2030" }]),
      "an extra key in the file": baseline([OTHER_ENTRY, KNOWN_ENTRY], { format: 1, ignore: [] }),
      "an unknown rule": baseline([OTHER_ENTRY, { ...KNOWN_ENTRY, rule: "no-such-rule" }]),
      "a count of 0": baseline([OTHER_ENTRY, { ...KNOWN_ENTRY, count: 0 }]),
      "a count that is not whole": baseline([OTHER_ENTRY, { ...KNOWN_ENTRY, count: 1.5 }]),
      "a reason of 9 characters": baseline([OTHER_ENTRY, { ...KNOWN_ENTRY, reason: "012345678" }]),
      "a reason of 9 characters and spaces": baseline([OTHER_ENTRY, { ...KNOWN_ENTRY, reason: "  012345678  " }]),
      "the same entry twice": baseline([OTHER_ENTRY, KNOWN_ENTRY, KNOWN_ENTRY]),
      "a text that is not YAML": "format: 1\naccept: [",
    };
    for (const [name, text] of Object.entries(malformed)) {
      const { problems, accepted } = apply([KNOWN, OTHER], text);
      expect(accepted, name).toBe(0);
      expect([...new Set(codes(problems))], name).toEqual(["SAST_BASELINE_INVALID", "SAST_FINDING"]);
      expect(problems.filter((problem) => problem.code === "SAST_FINDING"), name).toHaveLength(2);
    }
  });
});
