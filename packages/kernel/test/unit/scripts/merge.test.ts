import { describe, expect, it } from "vitest";
import { CI_CHECKS, CODE_CHECKS, isCode, logProves, parseArgs, preflightProves, refusals, type MergeFacts, type PullFacts } from "../../../../../scripts/merge.ts";
import { STEP_NAMES } from "../../../../../scripts/preflight-check.ts";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const CHECKS = [...CI_CHECKS, ...CODE_CHECKS].map((name) => ({ name, conclusion: "SUCCESS", status: "COMPLETED" }));
const PR: PullFacts = { headRefOid: SHA, state: "OPEN", isDraft: false, baseRefName: "main", mergeable: "MERGEABLE", changedFiles: 1, statusCheckRollup: CHECKS };
const CODE: MergeFacts = { sha: SHA, pr: PR, files: ["packages/kernel/src/x.ts"], behind: 0, records: true, status: true, alerts: [], proof: "x.macos.log" };
const DOCS: MergeFacts = { ...CODE, pr: { ...PR, changedFiles: 2, statusCheckRollup: CHECKS.slice(0, 2) }, files: ["docs/a.md", ".factory/state/runs.jsonl"], behind: 3, alerts: undefined, proof: undefined };

function pull(change: Partial<PullFacts>, base: MergeFacts = CODE): MergeFacts {
  return { ...base, pr: { ...(base.pr ?? PR), ...change } };
}

function firstCheck(conclusion: string, base: MergeFacts = CODE): MergeFacts {
  return pull({ statusCheckRollup: CHECKS.map((check, index) => (index === 0 ? { ...check, conclusion } : check)) }, base);
}

describe("refusals", () => {
  it("accepts a complete code pull request, and a docs one with no CodeQL, no proof and a head behind main", () => {
    expect(refusals(CODE)).toEqual([]);
    expect(refusals(DOCS)).toEqual([]);
  });

  it.each(CHECKS.map(({ name }) => name))("refuses a code pull request without the check %s", (name) => {
    expect(refusals(pull({ statusCheckRollup: CHECKS.filter((check) => check.name !== name) }))).toEqual([`check missing: ${name}`]);
  });

  it.each(["CANCELLED", "FAILURE", "SKIPPED", "NEUTRAL", "TIMED_OUT", "STALE"])("refuses a check that ended %s, on code and on docs", (conclusion) => {
    const reason = `check ${CI_CHECKS[0]}=${conclusion}`;
    expect(refusals(firstCheck(conclusion))).toEqual([reason]);
    expect(refusals(firstCheck(conclusion, DOCS))).toEqual([reason]);
  });

  const cases: readonly (readonly [string, MergeFacts, string])[] = [
    ["a check that still runs", pull({ statusCheckRollup: [...CHECKS, { name: "late", conclusion: "", status: "IN_PROGRESS" }] }), "check late=IN_PROGRESS"],
    ["a pending commit status", pull({ statusCheckRollup: [...CHECKS, { context: "box/ci", state: "PENDING" }] }), "check box/ci=PENDING"],
    ["a check with no result", pull({ statusCheckRollup: [...CHECKS, { name: "mute" }] }), "check mute=UNKNOWN"],
    ["the suite missing on docs", pull({ statusCheckRollup: CHECKS.slice(1, 2) }, DOCS), `check missing: ${CI_CHECKS[0]}`],
    ["another head", pull({ headRefOid: OTHER }), `head is ${OTHER}, not ${SHA}`],
    ["a conflict", pull({ mergeable: "CONFLICTING" }), "mergeable=CONFLICTING"],
    ["an unknown mergeable state", pull({ mergeable: "UNKNOWN" }), "mergeable=UNKNOWN"],
    ["a draft", pull({ isDraft: true }), "draft"],
    ["a merged pull request", pull({ state: "MERGED" }), "state MERGED"],
    ["another base", pull({ baseRefName: "dev" }), "base dev"],
    ["a cut file list", pull({ changedFiles: 2 }), "file list incomplete"],
    ["unreadable files", { ...CODE, files: undefined }, "file list incomplete"],
    ["an unreadable pull request", { ...CODE, pr: undefined }, "pull request not readable"],
    ["no proof", { ...CODE, proof: undefined }, "no proof of the macOS tests for this head"],
    ["an open alert", { ...CODE, alerts: ["#5 a.ts"] }, "open CodeQL alerts: #5 a.ts"],
    ["alerts that are not known", { ...CODE, alerts: "no analysis" }, "CodeQL alerts: no analysis"],
    ["alerts without an answer", { ...CODE, alerts: undefined }, "CodeQL alerts: no answer"],
    ["a head behind main", { ...CODE, behind: 1 }, "head is behind main by 1 (merge main, then run CI and the macOS tests again)"],
    ["an unknown distance to main", { ...CODE, behind: undefined }, "head is behind main by ? (merge main, then run CI and the macOS tests again)"],
    ["a problem of the exit check on docs", { ...DOCS, status: "EXIT_ADR_INDEX" }, "fx status check on main + this head: EXIT_ADR_INDEX"],
    ["an exit check without an answer", { ...CODE, status: undefined }, "fx status check on main + this head: no answer"],
    ["a records problem", { ...DOCS, records: false }, "check-records.sh: problem or no answer"],
  ];
  it.each(cases)("refuses %s, for that reason only", (_name, facts, reason) => {
    expect(refusals(facts)).toEqual([reason]);
  });

  it("refuses a pull request with no check at all, and takes one with no file list as code", () => {
    expect(refusals(pull({ statusCheckRollup: null }))).toEqual([...CI_CHECKS, ...CODE_CHECKS].map((name) => `check missing: ${name}`));
    expect(refusals({ ...DOCS, files: [] })).toContain(`check missing: ${CODE_CHECKS[0]}`);
  });
});

describe("isCode", () => {
  it("takes workflows, scripts, settings and nested Markdown as code, and documents, specs, records and the plan as not code", () => {
    for (const path of [".github/workflows/ci.yml", "scripts/a.ts", ".factory/project.yaml", ".gitleaks.toml", "packages/kernel/playbooks/a.md"]) expect(isCode(path)).toBe(true);
    for (const path of ["docs/a.md", ".factory/requests/REQ-001/request.md", ".factory/state/runs.jsonl", ".factory/plan.yaml", "README.md"]) expect(isCode(path)).toBe(false);
  });
});

describe("the proof of the macOS tests", () => {
  const SUMMARY = "\u001b[32m Test Files  160 passed | 2 skipped (162)\u001b[39m\n      Tests  553 passed (553)";
  const log = (last: string, summary = SUMMARY): string => `x\n${summary}\n\n${last}\n`;

  it("accepts a finished green log of that head only", () => {
    expect(logProves(log(`rc=0 head=${SHA}`), SHA)).toBe(true);
    expect(logProves(log(`rc=0 head=${OTHER}`), SHA)).toBe(false);
    expect(logProves(log(`rc=1 head=${SHA}`), SHA)).toBe(false);
    expect(logProves(log("Duration 3s"), SHA)).toBe(false);
    expect(logProves(`rc=0 head=${SHA}\n`, SHA)).toBe(false);
    expect(logProves(log(`rc=0 head=${SHA}`, " Test Files  1 failed | 3 passed (4)\n Tests  1 failed | 9 passed (10)"), SHA)).toBe(false);
  });

  const block = (change: { head?: string; platform?: string; macos?: string; result?: string } = {}): string =>
    [
      "<!-- preflight v1 -->",
      "preflight v1",
      `head ${change.head ?? SHA}`,
      `base ${OTHER}`,
      `platform ${change.platform ?? "darwin"}`,
      ...STEP_NAMES.map((name) => `step ${name} ${name === "test-macos" ? (change.macos ?? "pass pnpm test:macos exit 0") : "pass"}`),
      `result ${change.result ?? "pass"}`,
      "<!-- /preflight -->",
      "",
    ].join("\n");

  it("accepts a passing preflight of that head made on a Mac", () => {
    expect(preflightProves(`output of a command\n${block()}`, SHA)).toBe(true);
  });

  it.each([
    ["of another head", block({ head: OTHER })],
    ["made on Linux, macOS tests skipped", block({ platform: "linux", macos: "skip not macOS" })],
    ["said to be made on Linux, macOS tests passed", block({ platform: "linux" })],
    ["with failed macOS tests", block({ macos: "fail pnpm test:macos exit 1", result: "fail" })],
    ["whose result does not follow from its steps", block({ macos: "fail pnpm test:macos exit 1" })],
    ["that is cut", block().replace("<!-- /preflight -->", "")],
  ])("refuses a preflight %s", (_name, text) => {
    expect(preflightProves(text, SHA)).toBe(false);
  });
});

describe("parseArgs", () => {
  it("is a dry run unless --do is given", () => {
    expect(parseArgs(["12", SHA])).toEqual({ pull: "12", sha: SHA, merge: false, log: undefined, note: undefined });
    expect(parseArgs(["12", SHA, "--do", "--note", "text", "--log", "a.log"])).toEqual({ pull: "12", sha: SHA, merge: true, log: "a.log", note: "text" });
  });

  it.each([[[]], [["12"]], [["x", SHA]], [["12", SHA.slice(1)]], [["12", SHA, "more"]], [["12", SHA, "--log"]], [["12", SHA, "--log", "--do"]], [["12", SHA, "--force"]]])("refuses %j", (args: string[]) => {
    expect(parseArgs(args)).toBeUndefined();
  });
});
