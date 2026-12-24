import { describe, expect, it } from "vitest";
import {
  readSastReport,
  SAST_DEPTH_WARNING,
  sastArgs,
  sastCanaryProblems,
  sastPin,
  sastRuleProblems,
  sastScanProblems,
  sastTargets,
} from "../../../src/check/sast.ts";

const DIGEST = "0123456789abcdef".repeat(4);

function manifest(sha256: unknown, version: unknown = "2.2.0"): string {
  return JSON.stringify({ name: "demo", fx: { opengrepVersion: version, opengrepSha256: sha256 } });
}

/** A rule set with one rule per id; each rule must report in both of its canary files. */
function ruleSet(...ids: string[]) {
  return {
    rules: ids.map((id) => ({
      id,
      canary: {
        files: [
          { name: `${id}-one.ts`, text: () => "export {};\n" },
          { name: `${id}-two.ts`, text: () => "export {};\n" },
        ],
        found: [`${id}-one.ts`, `${id}-two.ts`],
      },
    })),
  };
}

function rulesText(...ids: string[]): string {
  return ["rules:", ...ids.map((id) => `  - id: ${id}`), ""].join("\n");
}

/** The code and message of the problem a reader returned, or nothing. */
function refusal(read: object): { code?: string; message?: string } {
  return "problem" in read ? (read.problem as { code: string; message: string }) : {};
}

function codes(problems: readonly { readonly code: string }[]): string[] {
  return [...new Set(problems.map((problem) => problem.code))];
}

describe("REQ-062/S-1 what is decided before a scan", () => {
  it("REQ-062/S-1/AC-1 gives the pin, the targets, the options and no problem for a matching rule set", () => {
    expect(sastPin(manifest({ "darwin-arm64": DIGEST }), "darwin", "arm64")).toEqual({ version: "2.2.0", sha256: DIGEST });
    expect(sastTargets(["b.cjs", "a/test/x.TS", "README.md", "b.cjs"])).toEqual(["a/test/x.TS", "b.cjs"]);
    expect(sastArgs("r.yaml")).toEqual([
      "scan",
      "--json",
      "--quiet",
      "--enable-interfile",
      "--interfile-dedup-by=source-sink",
      "--disable-nosem",
      "--max-target-bytes=0",
      "--timeout=30",
      "--jobs=4",
      "--config=r.yaml",
      ".",
    ]);
    expect(sastRuleProblems(rulesText("my-rule", "other-rule"), ruleSet("other-rule", "my-rule"))).toEqual([]);
  });

  it("REQ-062/S-1/AC-1 refuses a platform without a pin and a pin that is not whole", () => {
    const platform = refusal(sastPin(manifest({ "darwin-arm64": DIGEST }), "linux", "x64"));
    expect(platform.code).toBe("SAST_PLATFORM");
    expect(platform.message).toContain("linux-x64");

    const invalid: Readonly<Record<string, string>> = {
      "63 digits": manifest({ "darwin-arm64": DIGEST.slice(1) }),
      "65 digits": manifest({ "darwin-arm64": `${DIGEST}0` }),
      "upper case": manifest({ "darwin-arm64": DIGEST.toUpperCase() }),
      "no version": JSON.stringify({ fx: { opengrepSha256: { "darwin-arm64": DIGEST } } }),
      "no digests": JSON.stringify({ fx: { opengrepVersion: "2.2.0" } }),
      "no fx": "{}",
      "not JSON": "{",
    };
    for (const [name, text] of Object.entries(invalid)) expect(refusal(sastPin(text, "darwin", "arm64")).code, name).toBe("SAST_PIN_INVALID");
  });

  it("REQ-062/S-1/AC-1 refuses rules that are empty, unreadable, doubled or not those of the set", () => {
    const refused: readonly (readonly [string, string | undefined, ReturnType<typeof ruleSet>])[] = [
      ["empty set", "rules: []\n", ruleSet()],
      ["empty set, some rule", rulesText("my-rule"), ruleSet()],
      ["no text", undefined, ruleSet("my-rule")],
      ["not YAML", "rules: [", ruleSet("my-rule")],
      ["no list", "rules: my-rule\n", ruleSet("my-rule")],
      ["doubled in the text", rulesText("my-rule", "my-rule"), ruleSet("my-rule")],
      ["one more in the text", rulesText("my-rule", "other-rule"), ruleSet("my-rule")],
      ["one more in the set", rulesText("my-rule"), ruleSet("my-rule", "other-rule")],
    ];
    for (const [name, text, set] of refused) expect(codes(sastRuleProblems(text, set)), name).toEqual(["SAST_RULES_INVALID"]);
  });

  it("REQ-062/S-1/AC-1 keeps each of the eight extensions in any folder and nothing that only looks like one", () => {
    const kept = ["a.js", "b.jsx", "c.mjs", "d.cjs", "e.ts", "f.tsx", "g.mts", "h.cts", "node_modules/i.js", "vendor/j.min.js"];
    expect(sastTargets([...kept, "k.json", "l.ts.txt", "ts", "m.vue", "n.js/README"])).toEqual(kept);
  });
});

const PATH = "src/a.ts";

function depthWarning(id: string): string {
  return [
    "SemgrepWarning:",
    ` rule ${id}: the interfile search stopped at depth 3 with calls beyond it, so a longer chain of calls from a source to a sink is not followed; --interfile-depth raises the depth, --interfile-depth=-1 removes the limit`,
  ].join("\n");
}

const DEPTH = depthWarning("ab..claude.wt.my-rule");

const RESULT = { check_id: "tmp.x.my-rule", path: PATH, start: { line: 3, col: 1 }, end: { line: 5, col: 2 }, extra: { is_ignored: true }, is_ignored: true };

const REPORT: Readonly<Record<string, unknown>> = {
  version: "2.2.0",
  results: [RESULT],
  errors: [{ code: 2, level: "warn", type: "SemgrepWarning", message: DEPTH }],
  paths: { scanned: [`./${PATH}`] },
  skipped_rules: [],
};

function without(key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(REPORT).filter(([name]) => name !== key));
}

/** The problems of a scan of `src/a.ts` with the rule `my-rule` that printed these texts. */
function scan(report: Readonly<Record<string, unknown>>, stderr = ""): readonly { readonly code: string; readonly message: string }[] {
  const read = readSastReport(JSON.stringify(report), stderr);
  if (!("report" in read)) throw new Error(`the report is refused: ${JSON.stringify(read)}`);
  return sastScanProblems([PATH], read.report, ["my-rule"]);
}

describe("REQ-062/S-1 the verdict on a scan", () => {
  it("REQ-062/S-1/AC-2 reads an ignored result as a finding and accepts the depth warning of a known rule", () => {
    expect(readSastReport(JSON.stringify(REPORT), "")).toEqual({
      report: { findings: [{ rule: "my-rule", path: PATH, line: 3, endLine: 5 }], scanned: [PATH], skippedRules: [], warnings: [DEPTH] },
    });
    expect(scan(REPORT)).toEqual([]);
    expect(SAST_DEPTH_WARNING.exec(DEPTH)?.[1]).toBe("my-rule");
    expect(sastCanaryProblems(ruleSet("my-rule"), ["my-rule-one.ts", "my-rule-two.ts"].map((path) => ({ rule: "my-rule", path, line: 1, endLine: 1 })))).toEqual([]);
  });

  it("REQ-062/S-1/AC-2 refuses a report that lacks a part or holds a malformed entry", () => {
    const refused: Readonly<Record<string, string>> = {
      "not JSON": "opengrep crashed",
      "a list": "[]",
      "no text": "",
      "no results": JSON.stringify(without("results")),
      "no errors": JSON.stringify(without("errors")),
      "no skipped_rules": JSON.stringify(without("skipped_rules")),
      "no paths": JSON.stringify(without("paths")),
      "no paths.scanned": JSON.stringify({ ...REPORT, paths: {} }),
      "skipped_rules not a list": JSON.stringify({ ...REPORT, skipped_rules: {} }),
      "a scanned path not a text": JSON.stringify({ ...REPORT, paths: { scanned: [PATH, 1] } }),
      "an error without a message": JSON.stringify({ ...REPORT, errors: [{ level: "warn", type: "SemgrepWarning" }] }),
      "a result without a rule": JSON.stringify({ ...REPORT, results: [{ path: PATH, start: { line: 1 }, end: { line: 1 } }] }),
      "a result without a path": JSON.stringify({ ...REPORT, results: [{ check_id: "my-rule", start: { line: 1 }, end: { line: 1 } }] }),
      "a line not whole": JSON.stringify({ ...REPORT, results: [{ ...RESULT, start: { line: 1.5 } }] }),
      "no end line": JSON.stringify({ ...REPORT, results: [{ ...RESULT, end: {} }] }),
    };
    for (const [name, stdout] of Object.entries(refused)) expect(refusal(readSastReport(stdout, "")).code, name).toBe("SAST_REPORT_INVALID");
  });

  it("REQ-062/S-1/AC-2 refuses a scan that is not exactly the one requested, and every warning but the depth one", () => {
    const warned = (message: string): Record<string, unknown> => ({ ...REPORT, errors: [{ level: "info", type: "Other", message }] });
    const refused: Readonly<Record<string, readonly [Readonly<Record<string, unknown>>, string?]>> = {
      "a requested file left out": [{ ...REPORT, results: [], paths: { scanned: [] } }],
      "one more file scanned": [{ ...REPORT, paths: { scanned: [PATH, "src/b.ts"] } }],
      "a skipped rule": [{ ...REPORT, skipped_rules: ["my-rule"] }],
      "a finding of an unknown rule": [{ ...REPORT, results: [{ ...RESULT, check_id: "tmp.x.other-rule" }] }],
      "a finding in another file": [{ ...REPORT, results: [{ ...RESULT, path: "src/b.ts" }] }],
      "a time-out": [warned(`Timeout when running my-rule on ${PATH}`)],
      "the depth warning of an unknown rule": [warned(depthWarning("ab.other-rule"))],
      "a line after the depth warning": [warned(`${DEPTH}\nTimeout when running my-rule`)],
      "a line before the depth warning": [warned(`Timeout when running my-rule\n${DEPTH}`)],
      "a line on the error output": [REPORT, "\nsomething went wrong\n"],
    };
    for (const [name, [report, stderr]] of Object.entries(refused)) expect(codes(scan(report, stderr)), name).toEqual(["SAST_SCAN_INCOMPLETE"]);

    // each non-blank line of the error output is a warning of its own, after those of the report
    const read = readSastReport(JSON.stringify(REPORT), "first line\n  \nsecond line\n");
    expect("report" in read ? read.report.warnings : []).toEqual([DEPTH, "first line", "second line"]);

    // the message holds the first telling line, cut at 200 characters
    const [long] = scan(warned(`SemgrepWarning:\n${"x".repeat(300)}\nlast words`));
    expect(long?.message).toContain("x".repeat(200));
    expect(long?.message).not.toContain("x".repeat(201));
    expect(long?.message).not.toContain("last words");
  });

  it("REQ-062/S-1/AC-2 gives one missed canary per rule and file without a finding of that rule", () => {
    const problems = sastCanaryProblems(ruleSet("my-rule"), [
      { rule: "my-rule", path: "my-rule-one.ts", line: 1, endLine: 1 },
      { rule: "other-rule", path: "my-rule-two.ts", line: 1, endLine: 1 },
    ]);
    expect(problems.map((problem: { readonly code: string }) => problem.code)).toEqual(["SAST_CANARY_MISSED"]);
    expect(problems[0]?.message).toContain("my-rule-two.ts");
  });
});
