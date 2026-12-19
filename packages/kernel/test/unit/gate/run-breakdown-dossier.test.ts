import { describe, expect, it } from "vitest";
import { checkGateRecord, fingerprintText } from "../../../src/gate/fingerprint.ts";
import { gateStatus, runGate } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import type { StepRecord } from "../../../src/story/steps.ts";
import { ANSWERS, ANSWERS_TEXT, DECISIONS, DECISIONS_TEXT, DOMAIN, DOMAIN_TEXT, DOSSIER, QUESTIONS, QUESTIONS_TEXT, REQUEST_FILE } from "../../support/design-dossier.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const BREAKDOWN = `${REQ}/breakdown.md`;
const CHECKLIST = `${REQ}/checklists/breakdown.yaml`;
const AT = "2026-12-19T10:00:00.000Z";
const LATER = "2026-12-19T11:00:00.000Z";

/** No `rules` key, two Scope items and an empty `Stories` section. */
const REQUEST_TEXT = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Arithmetic",
  "wave: W0",
  "components: [kernel]",
  "---",
  "## Need",
  "Numbers.",
  "## Scope",
  "- Double a number.",
  "- Halve a number.",
  "## Stories",
  "",
].join("\n");

const BREAKDOWN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories",
  "### S-1 — Double",
  "Component: kernel",
  "Depends on: none",
  "Needs: N-1",
  "",
  "### S-2 — Halve",
  "Component: kernel",
  "Depends on: S-1",
  "Needs: N-2",
  "",
].join("\n");

function breakdownChecklist(): string {
  const lines = ["format: 1", "stage: breakdown", "target: REQ-010", "items:"];
  for (const id of ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"]) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${BREAKDOWN}#stories`);
  return lines.join("\n");
}

const BASE: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: ["format: 1", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n"),
  [`${ROOT}/${REQUEST_FILE}`]: REQUEST_TEXT,
  [`${ROOT}/${BREAKDOWN}`]: BREAKDOWN_TEXT,
  [`${ROOT}/${CHECKLIST}`]: breakdownChecklist(),
};

const DOSSIER_TEXTS: Readonly<Record<string, string>> = { [DOMAIN]: DOMAIN_TEXT, [DECISIONS]: DECISIONS_TEXT, [QUESTIONS]: QUESTIONS_TEXT, [ANSWERS]: ANSWERS_TEXT };
const DOSSIER_PATHS = Object.keys(DOSSIER_TEXTS);

const WITH_DOSSIER: Readonly<Record<string, string>> = {
  ...BASE,
  ...Object.fromEntries(Object.entries(DOSSIER_TEXTS).map(([path, text]) => [`${ROOT}/${path}`, text])),
};

/** The fingerprints a design gate takes of the request and the dossier as they are in `WITH_DOSSIER`. */
const DESIGN_FINGERPRINTS: Readonly<Record<string, string>> = Object.fromEntries(
  [REQUEST_FILE, ...DOSSIER_PATHS].map((path) => [path, fingerprintText(WITH_DOSSIER[`${ROOT}/${path}`] ?? "")]),
);

function designRecord(result: "pass" | "fail" = "pass"): GateRecord {
  return { at: AT, level: "L1", stage: "design", target: "REQ-010", result, problems: [], fingerprints: DESIGN_FINGERPRINTS, overridden: false };
}

function validated(fingerprints: Readonly<Record<string, string>> = DESIGN_FINGERPRINTS): StepRecord {
  return { at: LATER, level: "L1", target: "REQ-010", step: "design_validated", by: "Test Person", fingerprints };
}

async function breakdown(files: Readonly<Record<string, string>>, records: readonly GateRecord[], steps: readonly StepRecord[]): Promise<GateRecord> {
  const outcome = await runGate({ root: ROOT, stage: "breakdown", target: "REQ-010", fs: memoryFs(files), records, steps, level: "L1", at: LATER });
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function notValidated(result: GateRecord): { path: string | undefined; line: number; message: string }[] {
  return result.problems.filter((item) => item.code === "BREAKDOWN_DESIGN_NOT_VALIDATED").map((item) => ({ path: item.path, line: item.line, message: item.message }));
}

describe("REQ-032/S-7 the breakdown gate reads the dossier", () => {
  it("REQ-032/S-7/AC-2 a request with no dossier is unchanged, and a gated and validated dossier passes and is fingerprinted", async () => {
    const plain = await breakdown(BASE, [], []);
    expect(plain.problems).toEqual([]);
    expect(plain.result).toBe("pass");
    expect(Object.keys(plain.fingerprints).sort()).toEqual([REQUEST_FILE, BREAKDOWN].sort());

    const ready = await breakdown(WITH_DOSSIER, [designRecord()], [validated()]);
    expect(ready.problems).toEqual([]);
    expect(ready.result).toBe("pass");
    expect(Object.keys(ready.fingerprints).sort()).toEqual([REQUEST_FILE, BREAKDOWN, ...DOSSIER_PATHS].sort());
  });

  it("REQ-032/S-7/AC-2 a dossier not validated, validated on other fingerprints, not gated or changed since fails on the dossier", async () => {
    const notGated = "the dossier of REQ-010 has no valid passing design gate; run fx gate design REQ-010";
    const other = { ...DESIGN_FINGERPRINTS, [DOMAIN]: fingerprintText("another domain") };
    const edited = { ...WITH_DOSSIER, [`${ROOT}/${DOMAIN}`]: `${DOMAIN_TEXT}Extra note.\n` };
    const cases: readonly [string, GateRecord, Readonly<Record<string, string>>, readonly StepRecord[], string][] = [
      ["no validation", designRecord(), WITH_DOSSIER, [], "the dossier of REQ-010 is not validated; run fx design validate REQ-010"],
      ["other fingerprints", designRecord(), WITH_DOSSIER, [validated(other)], "the validation of the dossier of REQ-010 is out of date; run fx design validate REQ-010"],
      ["failed design gate", designRecord("fail"), WITH_DOSSIER, [validated()], notGated],
      ["dossier changed after the records", designRecord(), edited, [validated()], notGated],
    ];
    for (const [name, design, files, steps, message] of cases) {
      const result = await breakdown(files, [design], steps);
      expect(result.result, name).toBe("fail");
      expect(notValidated(result), name).toEqual([{ path: DOSSIER, line: 1, message }]);
    }
  });

  it("REQ-032/S-7/AC-3 a line added to the decisions or the answers stales the breakdown's gate", async () => {
    const design = designRecord();
    const gated = await breakdown(WITH_DOSSIER, [design], [validated()]);
    expect(gated.result).toBe("pass");
    const records = [design, gated];
    expect((await gateStatus(records, "REQ-010", ROOT, memoryFs(WITH_DOSSIER))).breakdown).toEqual(gated);
    for (const path of [DECISIONS, ANSWERS]) {
      const changed = memoryFs({ ...WITH_DOSSIER, [`${ROOT}/${path}`]: `${DOSSIER_TEXTS[path] ?? ""}One more line.\n` });
      expect((await gateStatus(records, "REQ-010", ROOT, changed)).breakdown, path).toBeNull();
      expect((await checkGateRecord(gated, ROOT, changed)).map((item) => [item.code, item.path]), path).toEqual([["UPSTREAM_CHANGED", path]]);
    }
  });

  it("REQ-032/S-7/AC-3 a dossier file created after the breakdown gate (a first answers.md) stales the breakdown's gate", async () => {
    // Q-1 is not blocking and D-1 names it: the dossier is gated and validated with no answers.md yet.
    const files = Object.fromEntries(Object.entries(WITH_DOSSIER).filter(([path]) => path !== `${ROOT}/${ANSWERS}`));
    const fingerprints = Object.fromEntries([REQUEST_FILE, DOMAIN, DECISIONS, QUESTIONS].map((path) => [path, fingerprintText(files[`${ROOT}/${path}`] ?? "")]));
    const design: GateRecord = { ...designRecord(), fingerprints };
    const steps = [validated(fingerprints)];
    const gated = await breakdown(files, [design], steps);
    expect(gated.result).toBe("pass");
    const records = [design, gated];
    expect((await gateStatus(records, "REQ-010", ROOT, memoryFs(files))).breakdown).toEqual(gated);

    const created = { ...files, [`${ROOT}/${ANSWERS}`]: ANSWERS_TEXT };
    expect((await breakdown(created, [design], steps)).result).toBe("fail");
    expect((await gateStatus(records, "REQ-010", ROOT, memoryFs(created))).breakdown).toBeNull();
  });
});
