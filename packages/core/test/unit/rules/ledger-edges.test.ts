/** Written by hand: what the mutation run of REQ-072 showed that no other unit test holds (request.md, "Mutation score"). */
import { describe, expect, it } from "vitest";
import { outputOf, parseCommandLine, parseLedger, parseStoryFile } from "../../../src/rules/boundary.ts";
import { ledgerOf, openStories } from "../../../src/rules/ledger.ts";
import { COMMIT, correctionRecord, entryId, finding, type LedgerRecords, ledgerRows, overrideRecord } from "../../support/ledger-records.ts";
import { at, gateRecord, runRecord, type StateRecord, stepRecord } from "../../support/read-records.ts";

const STORY = "REQ-010/S-1";
const COMMANDS = [
  { name: "alerts", arguments: [], digest: true },
  { name: "errors", arguments: [], open: true, byModel: true },
];
const READ = { ok: true, json: false, data: null, values: [] };

/** The message of a refused command line, or "accepted". */
function answer(...argv: readonly string[]): string {
  const line = parseCommandLine(argv, COMMANDS);
  return line.ok ? "accepted" : line.problem.message;
}

function ledger(alpha: LedgerRecords, beta: LedgerRecords = {}, dropped: Parameters<typeof ledgerOf>[0]["facts"] = []) {
  return ledgerOf({ ...ledgerRows({ alpha, beta }), causes: [], facts: dropped });
}

/** The records of one kind that the ledger keeps of these. */
function kept(kind: keyof LedgerRecords, records: readonly StateRecord[]) {
  return parseLedger(ledgerRows({ alpha: { [kind]: records } }))[kind];
}

describe("REQ-072 command lines and output, by hand", () => {
  it("each option is read by its own command, and the refusal names what is wrong", () => {
    expect(parseCommandLine(["alerts", "--digest"], COMMANDS)).toEqual({ ...READ, name: "alerts", digest: { since: null } });
    expect(parseCommandLine(["alerts", "--digest", "--since", at(1)], COMMANDS)).toEqual({ ...READ, name: "alerts", digest: { since: at(1) } });
    expect(parseCommandLine(["errors", "--open"], COMMANDS)).toEqual({ ...READ, name: "errors", open: true });
    expect(parseCommandLine(["errors", "--by-model"], COMMANDS)).toEqual({ ...READ, name: "errors", byModel: true });
    expect(answer("errors", "--digest")).toBe("errors takes no --digest and no --since");
    expect(answer("errors", "--since", at(1))).toBe("errors takes no --digest and no --since");
    expect(answer("alerts", "--since", at(1))).toBe("--since needs --digest");
    expect(answer("alerts", "--open")).toBe("alerts takes no --open");
    expect(answer("alerts", "--by-model")).toBe("alerts takes no --by-model");
    expect(answer("errors", "--by-model", "--open")).toBe("--by-model takes no --open");
    expect(answer("errors", "--force")).toBe("unknown option --force");
    expect(answer("errors", "--open", "--open")).toBe("--open is given twice");
    expect(answer("alerts", "--data", "")).toBe("--data needs a folder");
    expect(answer("alerts", "--data", "--json")).toBe("--data needs a folder");
    expect(answer("alerts", "extra")).toBe("alerts takes 0 arguments, not 1");
    expect(answer()).toBe("a command is needed");
    expect(answer("other")).toBe("unknown command other");
  });

  it("--since takes a whole ISO time with its zone, and nothing around it", () => {
    for (const time of ["2026-01-31T10:20Z", "2026-01-31T10:20:30Z", "2026-01-31T10:20:30.12+01:30"]) {
      expect(answer("alerts", "--digest", "--since", time), time).toBe("accepted");
    }
    const refused = ["2026-01-31", "2026-01-31T10:20", "2026-02-30T10:20Z", "2026-01-31T1:20Z", "2026-01-31T10:2Z", "2026-01-31T10:20:3Z", "2026-01-31T10:20:30.Z", "2026-01-31T10:20Z ", " 2026-01-31T10:20Z", "2026-01-31T25:20Z"];
    for (const time of refused) expect(answer("alerts", "--digest", "--since", time), time).toMatch(/^--since needs an ISO time/);
  });

  it("the output holds the values and the problems, and the status follows the codes", () => {
    const problem = (code: string) => ({ code, message: "a message", line: 1 });
    const text = { values: { entries: 1 }, text: "one line" };
    expect(outputOf(true, { ...text, problems: [] })).toEqual({ stdout: '{"entries":1,"problems":[]}\n', stderr: "", status: 0 });
    expect(outputOf(false, { ...text, problems: [] })).toEqual({ stdout: "one line\n", stderr: "", status: 0 });
    expect(outputOf(false, { ...text, text: "", problems: [problem("LIST_EMPTY")] })).toEqual({ stdout: "", stderr: "LIST_EMPTY a message\n", status: 1 });
    expect(outputOf(false, { ...text, problems: [problem("LIST_EMPTY"), problem("USAGE")] }).status).toBe(2);
    expect(outputOf(false, { ...text, problems: [problem("INTERNAL")] }).status).toBe(2);
  });

  it("a story file needs both lines of its front matter, and only its AC headings of level 3 count", () => {
    const front = ["---", "component: kernel", "---"];
    const body = ["### AC-1", "### AC-12 — two figures", "## AC-3 — another level", "### About AC-4", "### AC-x"];
    expect(parseStoryFile([...front, ...body].join("\n"))).toEqual({ component: "kernel", files: null, criteria: 2 });
    expect(parseStoryFile(["component: kernel", "---", ...body].join("\n"))).toBeNull();
    expect(parseStoryFile(["---", "component: kernel", ...body].join("\n"))).toBeNull();
  });
});

describe("REQ-072 the records and the ledger, by hand", () => {
  it("a record without a time, a target or a needed field is left out, and the others stay", () => {
    const gate = gateRecord(STORY, 1, { result: "fail" });
    const broken = [{ ...gate, at: "yesterday" }, { ...gate, target: "" }, gateRecord(STORY, 1, { stage: null }), gateRecord(STORY, 1, { result: 4 }), gateRecord(STORY, 1, { overridden: "no" })];
    expect(kept("gates", [...broken, gate])).toMatchObject([{ project: "alpha", at: at(1), target: STORY, result: "fail", code: null }]);
    expect(kept("overrides", [overrideRecord(STORY, 1, { stage: "" }), overrideRecord(STORY, 2)])).toMatchObject([{ at: at(2), stage: "build" }]);
    expect(kept("steps", [stepRecord(STORY, 1, "Not A Word"), stepRecord(STORY, 2, "review")])).toMatchObject([{ at: at(2), findings: [] }]);
    const problems = [{ code: "a sentence" }, "text", { code: "SECOND_CODE" }, { code: "THIRD" }];
    expect(kept("gates", [gateRecord(STORY, 1, { problems })])).toMatchObject([{ code: "SECOND_CODE" }]);
  });

  it("a correction keeps only a whole commit name, and a `closes` that is not a text names nothing", () => {
    const commits = [COMMIT, `${COMMIT} and more`, `x${COMMIT}`, "abc"].map((commit, index) => correctionRecord(STORY, index + 1, { commit }));
    expect(kept("corrections", commits)).toMatchObject([{ commit: COMMIT }, { commit: null }, { commit: null }, { commit: null }]);
    const closes = [undefined, null, "E-0123456789ab", 4].map((value, index) => correctionRecord(STORY, index + 1, { closes: value }));
    expect(kept("corrections", closes)).toMatchObject([{ closes: null }, { closes: null }, { closes: "E-0123456789ab" }, { closes: "" }]);
  });

  it("the owner is the latest run of the same project, also when a run of another project is later", () => {
    const own = runRecord(STORY, 1, { requested_model: "model-own" });
    const same = runRecord(STORY, 3, { requested_model: "model-same-time" });
    const foreign = runRecord(STORY, 2, { requested_model: "model-foreign" });
    const [first, second] = [gateRecord(STORY, 2, { result: "fail" }), gateRecord(STORY, 3, { result: "fail" })];
    const entries = ledger({ runs: [own, same], gates: [first, second] }, { runs: [foreign] });
    expect(entries.map(({ id, owner }) => [id, owner.model])).toEqual([
      [entryId(first), "model-own"],
      [entryId(second), "model-same-time"],
    ]);
  });

  it("evidence of the same moment closes nothing, and the earliest evidence is the one that is named", () => {
    const failed = gateRecord(STORY, 5, { result: "fail" });
    const passes = [9, 7, 5].map((minute) => gateRecord(STORY, minute));
    expect(ledger({ gates: [failed, ...passes.slice(2)] })).toMatchObject([{ state: "open", evidence: null }]);
    expect(ledger({ gates: [failed, ...passes] })).toMatchObject([{ state: "closed", evidence: { kind: "gate", at: at(7) } }]);
    expect(ledger({ gates: [failed], overrides: [overrideRecord(STORY, 6)] })).toMatchObject([{ state: "overridden", evidence: { kind: "override", at: at(6) } }]);
  });

  it("only a review step gives findings, a correction needs a later one, and the entries are in the order of time", () => {
    const review = stepRecord(STORY, 3, "review", { findings: [finding("fix")] });
    const other = stepRecord(STORY, 4, "review_red", { findings: [finding("fix")] });
    const correction = correctionRecord(STORY, 2);
    const early = correctionRecord(STORY, 1, { closes: entryId(correction), commit: COMMIT });
    const entries = ledger({ steps: [review, other], corrections: [correction, early], gates: [gateRecord(STORY, 1, { result: "fail" })] });
    expect(entries.map(({ source, state }) => [source, state])).toEqual([["gate", "open"], ["correction", "open"], ["finding", "open"]]);
  });

  it("an entry is dropped only for its own project, request and story, among the facts of several requests", () => {
    const gates = [STORY, "REQ-011/S-1", "REQ-010/S-2", "REQ-010"].map((target, index) => gateRecord(target, index + 1, { result: "fail" }));
    const facts = [{ project: "alpha", request: "REQ-010", dropped: ["S-1"] }, { project: "alpha", request: "REQ-012", dropped: ["S-2"] }];
    const entries = ledger({ gates }, { gates: [gateRecord(STORY, 5, { result: "fail" })] }, facts);
    expect(entries.map(({ state }) => state)).toEqual(["dropped", "open", "open", "open", "open"]);
    expect(openStories(entries)).toEqual([
      { project: "alpha", request: "REQ-011", stories: ["S-1"] },
      { project: "alpha", request: "REQ-010", stories: ["S-2"] },
      { project: "beta", request: "REQ-010", stories: ["S-1"] },
    ]);
  });
});
