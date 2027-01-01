import { describe, expect, it } from "vitest";
import { CI_CHECKS, CODE_CHECKS, logProves, parseArgs, parseGate, preflightProves, readSast, refusals, type MergeFacts, type PullFacts } from "../../../../../scripts/merge.ts";
import { STEP_NAMES } from "../../../../../scripts/preflight-check.ts";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const CHECKS = [...CI_CHECKS, ...CODE_CHECKS].map((name) => ({ name, conclusion: "SUCCESS", status: "COMPLETED" }));
const PR: PullFacts = { headRefOid: SHA, state: "OPEN", isDraft: false, baseRefName: "main", mergeable: "MERGEABLE", changedFiles: 1, statusCheckRollup: CHECKS };
const GO = { path: "verify-pr-12.md", text: `VERDICT GO ${SHA}\n\nNo finding.\n` };
const CODE: MergeFacts = { pull: "12", reviewGate: { answer: "closed", why: "not measured" }, reviews: [GO], sha: SHA, pr: PR, kind: "code", files: ["packages/kernel/src/x.ts"], behind: 0, records: true, status: true, gate: true, alerts: [], sast: true, proof: "x.macos.log" };
const DOCS: MergeFacts = { ...CODE, pr: { ...PR, changedFiles: 2, statusCheckRollup: CHECKS.slice(0, 2) }, kind: "document", files: ["docs/a.md", ".factory/state/runs.jsonl"], behind: 3, alerts: undefined, sast: undefined, proof: undefined };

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
    expect(refusals({ ...DOCS, kind: "tested-document" })).toEqual([]);
  });

  it.each(CHECKS.map(({ name }) => name))("refuses a code pull request without the check %s", (name) => {
    const facts = pull({ statusCheckRollup: CHECKS.filter((check) => check.name !== name) });
    expect(refusals(facts)).toEqual([`check missing: ${name}`]);
    // A `pass` of the review gate asks for no report, and still asks for every check.
    expect(refusals({ ...facts, reviewGate: { answer: "pass", why: "GO" }, reviews: [] })).toEqual([`check missing: ${name}`]);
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
    [
      "a proof that ran in part",
      { ...CODE, proof: undefined, partial: "x.preflight.log" },
      "no proof of the macOS tests for this head: x.preflight.log ran them in part only; a reduced preflight is never a proof (run pnpm test:macos)",
    ],
    ["an open alert", { ...CODE, alerts: ["#5 a.ts"] }, "open CodeQL alerts: #5 a.ts"],
    ["alerts that are not known", { ...CODE, alerts: "no analysis" }, "CodeQL alerts: no analysis"],
    ["alerts without an answer", { ...CODE, alerts: undefined }, "CodeQL alerts: no answer"],
    ["a SAST finding", { ...CODE, sast: "a.ts:3 SAST_FINDING" }, "fx check sast on the head: a.ts:3 SAST_FINDING"],
    ["a head with no SAST answer", { ...CODE, sast: undefined }, "fx check sast on the head: no answer"],
    ["a head behind main", { ...CODE, behind: 1 }, "head is behind main by 1 (merge main, then run CI and the macOS tests again)"],
    ["an unknown distance to main", { ...CODE, behind: undefined }, "head is behind main by ? (merge main, then run CI and the macOS tests again)"],
    ["a problem of the exit check on docs", { ...DOCS, status: "EXIT_ADR_INDEX" }, "fx status check on main + this head: EXIT_ADR_INDEX"],
    ["an exit check without an answer", { ...CODE, status: undefined }, "fx status check on main + this head: no answer"],
    ["a records problem", { ...DOCS, records: false }, "check-records.sh: problem or no answer"],
    ["a gate that is not code of main", { ...DOCS, gate: "is not on a commit of main" }, "the gate's own code is not on a commit of main"],
    ["a gate whose own code was not checked", { ...CODE, gate: undefined }, "the gate's own code was not checked"],
  ];
  it.each(cases)("refuses %s, for that reason only", (_name, facts, reason) => {
    expect(refusals(facts)).toEqual([reason]);
    // A `pass` of the review gate stands for the report only: every other reason still refuses.
    expect(refusals({ ...facts, reviewGate: { answer: "pass", why: "GO" }, reviews: [] })).toEqual([reason]);
  });

  it("refuses a pull request with no check at all, and takes a change of unknown kind as code", () => {
    expect(refusals(pull({ statusCheckRollup: null }))).toEqual([...CI_CHECKS, ...CODE_CHECKS].map((name) => `check missing: ${name}`));
    expect(refusals({ ...DOCS, kind: undefined })).toContain(`check missing: ${CODE_CHECKS[0]}`);
  });
});

describe("the review of the pull request (UN-37)", () => {
  const reviewed = (base: MergeFacts, ...texts: (string | undefined)[]): string[] => refusals({ ...base, reviews: texts.map((text) => ({ path: "r.md", text })) });
  const ONLY = "(a later review is read under the name verify-pr-12.md only)";
  const WRONG = 'review report r.md: first line is not "VERDICT GO <full head sha>"';

  const cases: readonly (readonly [string, string | undefined, string])[] = [
    ["that cannot be read", undefined, "review report r.md: not readable"],
    ["that is empty", "", WRONG],
    ["that says NO-GO", `VERDICT NO-GO ${SHA}\n`, "review report r.md: NO-GO"],
    ["that says NO-GO with a colon", `VERDICT: NO-GO, PR #12, head ${SHA}\n`, "review report r.md: NO-GO"],
    ["of another head", `VERDICT GO ${OTHER}\n`, `review report r.md: it reviewed ${OTHER}, not ${SHA}`],
    ["with a short sha", `VERDICT GO ${SHA.slice(0, 8)}\n`, WRONG],
    ["with text after the sha", `VERDICT GO ${SHA} round 1\n`, WRONG],
    ["with a colon after VERDICT", `VERDICT: GO ${SHA}\n`, WRONG],
    ["whose verdict is not on the first line", `# Review\nVERDICT GO ${SHA}\n`, WRONG],
    ["with a second, differing verdict line", `VERDICT GO ${SHA}\ntext\nVERDICT NO-GO ${SHA}\n`, "review report r.md: two differing verdict lines"],
    ["with a second verdict line in bold", `VERDICT GO ${SHA}\n**VERDICT: REJECTED**\n`, "review report r.md: two differing verdict lines"],
  ];
  it.each(cases)("refuses a report %s, on code and on docs", (_name, text, reason) => {
    expect(reviewed(CODE, text)).toEqual([`${reason} ${ONLY}`]);
    expect(reviewed(DOCS, text)).toEqual([`${reason} ${ONLY}`]);
  });

  it("refuses a code and a docs pull request with no report", () => {
    const reason = "no review report verify-pr-12.md in the folders of FACTORY_PROOF_DIRS (fx review gate is closed: not measured)";
    expect(reviewed(CODE)).toEqual([reason]);
    expect(reviewed(DOCS)).toEqual([reason]);
  });

  it("accepts the same verdict line twice, and refuses when one of two reports is not a GO of this head", () => {
    expect(reviewed(CODE, `VERDICT GO ${SHA}\nVERDICT GO ${SHA}\n`)).toEqual([]);
    expect(reviewed(CODE, GO.text, `VERDICT NO-GO ${SHA}\n`)).toEqual([`review report r.md: NO-GO ${ONLY}`]);
  });

  it.each([
    ["passes with no report, and does not read one that says NO-GO", { answer: "pass", why: "GO" }, []],
    ["refuses with its reason, whatever the report says", { answer: "refused", why: "there is no record" }, ["fx review gate: there is no record"]],
    ["refuses without an answer, whatever the report says", undefined, ["fx review gate: no answer"]],
  ] as const)("asks for the report when the review gate is closed only: it %s", (_name, reviewGate, reasons) => {
    for (const base of [CODE, DOCS]) {
      for (const texts of [[], [GO.text], [`VERDICT NO-GO ${SHA}\n`]]) expect(reviewed({ ...base, reviewGate }, ...texts)).toEqual(reasons);
    }
  });

  it("reads one whole line of the review gate, and takes anything else for no answer", () => {
    expect(parseGate("REVIEW GATE closed no threshold is decided\n")).toEqual({ answer: "closed", why: "no threshold is decided" });
    expect(parseGate("REVIEW GATE pass GO of this head\n")).toEqual({ answer: "pass", why: "GO of this head" });
    expect(parseGate("REVIEW GATE refused NO-GO\n")).toEqual({ answer: "refused", why: "NO-GO" });
    for (const text of ["", "REVIEW GATE pass GO", "REVIEW GATE pass\n", "REVIEW GATE open GO\n", " REVIEW GATE pass GO\n", "REVIEW GATE refused a\nREVIEW GATE pass b\n", "note\nREVIEW GATE closed a\n"]) {
      expect(parseGate(text)).toBeUndefined();
    }
  });
});

describe("the SAST scan of a code pull request", () => {
  const SUMMARY = "0 problems in 1298 files, 110 accepted\n";

  it("is green only when the check scanned files, found nothing and exited 0", () => {
    expect(readSast({ ok: true, out: `note: the search stopped at depth 3\n${SUMMARY}`, err: "" })).toBe(true);
  });

  it.each([
    ["a finding", false, "a.ts:3 SAST_FINDING\n1 problems in 1298 files, 0 accepted\n", ""],
    ["a failed run that prints a green line", false, SUMMARY, ""],
    ["a scan of no file", true, "0 problems in 0 files, 0 accepted\n", ""],
    ["another output", true, "ok\n", ""],
    ["no Opengrep", false, "SAST_BINARY_MISSING no executable opengrep in PATH\n", ""],
  ])("says what the check said for %s", (_name, ok, out, err) => {
    expect(readSast({ ok, out, err })).toBe(out.trim());
    // A failed process also gives its command line: the findings are what is said.
    expect(readSast({ ok: false, out, err: "Command failed: node main.ts check sast" })).toBe(out.trim());
  });

  it("says what the process said when the check printed nothing", () => {
    expect(readSast({ ok: false, out: "", err: "spawn node ENOENT" })).toBe("spawn node ENOENT");
  });

  it("says that there is no answer when the check printed nothing", () => {
    expect(readSast({ ok: true, out: "", err: "" })).toBe("no answer");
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
    expect(logProves(log(`rc=0 head=${SHA}`, "No test files found, exiting with code 0"), SHA)).toBe(false);
    expect(logProves(log(`rc=0 head=${SHA}`, " Test Files  2 skipped (2)\n Tests  9 skipped (9)"), SHA)).toBe(false);
  });

  const block = (change: { head?: string; platform?: string; macos?: string; result?: string; relies?: string } = {}): string =>
    [
      "<!-- preflight v1 -->",
      "preflight v1",
      `head ${change.head ?? SHA}`,
      `base ${OTHER}`,
      `platform ${change.platform ?? "darwin"}`,
      ...(change.relies === undefined ? [] : [`relies ${change.relies}`]),
      ...STEP_NAMES.map((name) => `step ${name} ${name === "test-macos" ? (change.macos ?? "pass pnpm test:macos exit 0, 182 test files and 720 tests passed") : "pass"}`),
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
    ["whose macOS step does not say how many tests ran", block({ macos: "pass pnpm test:macos exit 0" })],
    ["whose macOS step ran no test file", block({ macos: "pass pnpm test:macos exit 0, 0 test files and 0 tests passed" })],
    ["whose macOS step ran files without a test", block({ macos: "pass pnpm test:macos exit 0, 2 test files and 0 tests passed" })],
    ["that ran the host tests only", block({ macos: "pass host tests and scripts/test only" })],
    ["that relies on a request check", block({ macos: "pass host tests and scripts/test only", relies: `request-check REQ-9 ${OTHER}` })],
    ["that claims the whole list and relies all the same", block({ relies: `request-check REQ-9 ${OTHER}` })],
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
