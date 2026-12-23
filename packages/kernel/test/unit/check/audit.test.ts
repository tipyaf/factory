import { describe, expect, it } from "vitest";
import { auditProblems } from "../../../src/check/audit.ts";
import type { Problem } from "../../../src/spec/read.ts";

const TODAY = "2026-12-23";
const YESTERDAY = "2026-12-22";
const IN_30_DAYS = "2027-01-22";
const IN_31_DAYS = "2027-01-23";

const MODERATE = "GHSA-aaaa-bbbb-cccc";
const HIGH = "GHSA-dddd-eeee-ffff";
const CRITICAL = "GHSA-gggg-hhhh-jjjj";

interface Advisory {
  readonly github_advisory_id: string;
  readonly severity: string;
  readonly module_name: string;
  readonly title: string;
}

function advisory(id: string, severity: string): Advisory {
  return { github_advisory_id: id, severity, module_name: `${severity}-package`, title: `A ${severity} fault` };
}

/** A report of `pnpm audit --json` with these advisories, its counts taken from them unless given. */
function report(advisories: readonly Advisory[], counts?: Readonly<Record<string, number>>): string {
  const count = (severity: string): number => advisories.filter((item) => item.severity === severity).length;
  const vulnerabilities = Object.fromEntries(["info", "low", "moderate", "high", "critical"].map((severity) => [severity, count(severity)]));
  return JSON.stringify({
    actions: [],
    advisories: Object.fromEntries(advisories.map((item, index) => [String(1000 + index), item])),
    muted: [],
    metadata: { vulnerabilities: { ...vulnerabilities, ...counts }, dependencies: 10 },
  });
}

const THREE = report([advisory(MODERATE, "moderate"), advisory(HIGH, "high"), advisory(CRITICAL, "critical")]);

function allowFile(expires: string, entry: Readonly<Record<string, string>> = {}): string {
  const fields = { advisory: HIGH, reason: "the vulnerable path is not used", expires, ...entry };
  const rows = Object.entries(fields).map(([key, value], index) => `${index === 0 ? "  - " : "    "}${key}: ${value}`);
  return ["format: 1", "allow:", ...rows, ""].join("\n");
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item) => item.code);
}

describe("REQ-057/S-2 what the audit refuses", () => {
  it("REQ-057/S-2/AC-2 refuses the critical advisory and lets through the high one an entry of 30 days names", () => {
    const result = auditProblems({ report: THREE, allowText: allowFile(IN_30_DAYS), today: TODAY });
    const problems: readonly Problem[] = result.problems;
    expect(codes(problems)).toEqual(["AUDIT_ADVISORY"]);
    for (const part of [CRITICAL, "critical", "critical-package", "A critical fault"]) expect(problems[0]?.message).toContain(part);
    expect(result.excepted).toEqual([HIGH]);

    expect(auditProblems({ report: report([advisory(MODERATE, "moderate")]), allowText: undefined, today: TODAY })).toEqual({ problems: [], excepted: [] });
  });

  it("REQ-057/S-2/AC-2 an entry holds through its last day, and an entry of 31 days or with a fault is AUDIT_ALLOW_INVALID", () => {
    const high = report([advisory(HIGH, "high")]);
    expect(auditProblems({ report: high, allowText: allowFile(TODAY), today: TODAY })).toEqual({ problems: [], excepted: [HIGH] });
    const expired = auditProblems({ report: high, allowText: allowFile(YESTERDAY), today: TODAY });
    expect(codes(expired.problems)).toContain("AUDIT_ADVISORY");
    expect(expired.excepted).toEqual([]);

    const faults: Readonly<Record<string, string>> = {
      "31 days": allowFile(IN_31_DAYS),
      "a short reason": allowFile(TODAY, { reason: '"  too short  "' }),
      "another key": allowFile(TODAY, { note: "more" }),
      "not an advisory id": allowFile(TODAY, { advisory: "CVE-2026-0001" }),
      "not a date": allowFile("2026-13-01"),
      "another format": allowFile(TODAY).replace("format: 1", "format: 2"),
      "not a list": "format: 1\nallow: all\n",
    };
    for (const [name, allowText] of Object.entries(faults)) {
      const result = auditProblems({ report: high, allowText, today: TODAY });
      expect(codes(result.problems), name).toContain("AUDIT_ALLOW_INVALID");
    }
  });

  it("REQ-057/S-2/AC-2 a report it cannot read, or that contradicts itself, is AUDIT_UNREADABLE", () => {
    const reports: Readonly<Record<string, string | undefined>> = {
      "no report": undefined,
      "not JSON": "ERR_PNPM_AUDIT",
      "an error": JSON.stringify({ ...(JSON.parse(report([])) as object), error: { code: "ERR_PNPM_AUDIT_BAD_RESPONSE", message: "down" } }),
      "no advisories": JSON.stringify({ metadata: { vulnerabilities: { high: 0, critical: 0 } } }),
      "no counts": JSON.stringify({ advisories: {}, metadata: {} }),
      "one high counted, none listed": report([], { high: 1 }),
      "one critical counted, a moderate listed": report([advisory(MODERATE, "moderate")], { critical: 1 }),
    };
    for (const [name, text] of Object.entries(reports)) {
      const result = auditProblems({ report: text, allowText: undefined, today: TODAY });
      expect(codes(result.problems), name).toEqual(["AUDIT_UNREADABLE"]);
    }
  });

  it("REQ-057/S-2/AC-2 an advisory of an unknown severity is refused, one below high is not", () => {
    const listed = [advisory(MODERATE, "info"), advisory(HIGH, "low"), advisory(CRITICAL, "severe")];
    const problems: readonly Problem[] = auditProblems({ report: report(listed), allowText: undefined, today: TODAY }).problems;
    expect(codes(problems)).toEqual(["AUDIT_ADVISORY"]);
    expect(problems[0]?.message).toContain(CRITICAL);
  });
});
