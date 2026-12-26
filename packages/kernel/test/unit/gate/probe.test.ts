import { describe, expect, it } from "vitest";
import { runGate } from "../../../src/gate/run.ts";
import type { RecordedProblem } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQUESTS = ".factory/requests";
const REQ = `${REQUESTS}/REQ-010`;
const PROBE = `${REQ}/probe.md`;
const SPECS_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];
const ACCEPTANCE_ITEMS = ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"];

interface Request {
  readonly wave?: string;
  readonly outOfScope?: string;
  readonly notes?: string;
  /** Files beside the request, by path from the root. */
  readonly files?: Readonly<Record<string, string>>;
  readonly stage?: "specs" | "acceptance";
}

function requestText({ wave = "W3", outOfScope = "- Nothing.", notes = "" }: Request): string {
  return [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Demo",
    `wave: ${wave}`,
    "components: [kernel]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Out of scope",
    outOfScope,
    "## Stories",
    "- S-1 — First",
    "## Notes",
    "The order is free.",
    notes,
    "",
  ].join("\n");
}

function checklist(stage: string, items: readonly string[]): string {
  return ["format: 1", `stage: ${stage}`, "target: REQ-010", "items:", ...items.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`]), ""].join("\n");
}

/** The problems the probe rule adds to the request's gate; the security ones have their own tests. */
async function probeProblems(request: Request): Promise<RecordedProblem[]> {
  const files = {
    ".factory/project.yaml": "format: 1\ncomponents:\n  kernel: {}\n",
    [`${REQ}/request.md`]: requestText(request),
    [`${REQ}/checklists/specs.yaml`]: checklist("specs", SPECS_ITEMS),
    [`${REQ}/checklists/acceptance.yaml`]: checklist("acceptance", ACCEPTANCE_ITEMS),
    ...request.files,
  };
  const fs = memoryFs(Object.fromEntries(Object.entries(files).map(([path, text]) => [`${ROOT}/${path}`, text])));
  const outcome = await runGate({ root: ROOT, stage: request.stage ?? "specs", target: "REQ-010", fs, records: [], level: "L1", at: "2026-12-26T10:00:00.000Z" });
  if (outcome.kind !== "done") throw new Error(`no checklist: ${outcome.checklist}`);
  return outcome.record.problems.filter((problem) => problem.code.startsWith("PROBE_"));
}

async function codes(request: Request): Promise<string[]> {
  return (await probeProblems(request)).map((problem) => problem.code);
}

describe("REQ-066/S-4 the probe of a request", () => {
  it("REQ-066/S-4/AC-1 neither line, or a reason under ten characters, gives PROBE_LINE_MISSING", async () => {
    const cases: readonly Request[] = [
      {},
      { notes: "No probe: too short" },
      { notes: "No probe:   123456789   " },
      { notes: "The file probe.md is for later.", files: { [PROBE]: "It works.\n" } },
      { outOfScope: "No probe: it changes the text of one page only." },
    ];
    for (const request of cases) {
      const problems = await probeProblems(request);
      const name = JSON.stringify(request);
      expect(problems.map((problem) => problem.code), name).toEqual(["PROBE_LINE_MISSING"]);
      expect(problems[0]?.path, name).toBe(`${REQ}/request.md`);
      expect(problems[0]?.message, name).toMatch(/operating system/);
      expect(problems[0]?.message, name).toMatch(/terminal/);
      expect(problems[0]?.message, name).toMatch(/outside tool/);
    }
  });

  it("REQ-066/S-4/AC-1 a missing, blank or outside probe file gives PROBE_FILE_MISSING, even when the outside file exists", async () => {
    const cases: readonly Request[] = [
      { notes: "**Probe**: probe.md" },
      { notes: "**Probe**: probe.md", files: { [PROBE]: " \n\t\n" } },
      { notes: "**Probe**: probe.md", files: { [`${PROBE}/notes.md`]: "It works.\n" } },
      { notes: "Probe: ../probe.md", files: { [`${REQUESTS}/probe.md`]: "It works.\n" } },
      { notes: "Probe: probes/probe.md", files: { [`${REQ}/probes/probe.md`]: "It works.\n" } },
      { notes: "Probe: probes\\probe.md", files: { [`${REQ}/probes\\probe.md`]: "It works.\n" } },
      { notes: "Probe: probe..md", files: { [`${REQ}/probe..md`]: "It works.\n" } },
    ];
    for (const request of cases) expect(await codes(request), JSON.stringify(request)).toEqual(["PROBE_FILE_MISSING"]);
  });

  it("REQ-066/S-4/AC-1 a good file or a good reason passes, and only the specs stage of W3 to W6 is checked", async () => {
    for (const wave of ["W3", "W4", "W5", "W6"]) expect(await codes({ wave }), wave).toEqual(["PROBE_LINE_MISSING"]);

    const good: readonly Request[] = [
      { notes: "**Probe**: probe.md", files: { [PROBE]: "It works.\n" } },
      { notes: "- Probe: terminal.md", files: { [`${REQ}/terminal.md`]: "It works.\n" } },
      { notes: "No probe: it changes the text of one page only." },
      { notes: "- **No probe**: 1234567890" },
      { wave: "W0" },
      { wave: "W1" },
      { wave: "W2" },
      { stage: "acceptance" },
    ];
    for (const request of good) expect(await codes(request), JSON.stringify(request)).toEqual([]);
  });
});
