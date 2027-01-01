import { describe, expect, it } from "vitest";
import { docInvariants } from "../../../src/check/doc-invariants.ts";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { gateStatus } from "../../../src/gate/run.ts";
import type { LotState } from "../../../src/measure/status.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

type Problem = ReturnType<typeof docInvariants>[number];

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const REQUEST = `${REQ}/request.md`;
const S1 = `${REQ}/stories/S-1.md`;
const S2 = `${REQ}/stories/S-2.md`;
const AT = "2026-12-10T09:00:00.000Z";

function story(id: string, behaviour: string): string {
  return `---\nformat: 1\nid: ${id}\nrequest: REQ-010\ntitle: Story ${id}\ncomponent: kernel\nrules: []\n---\n## Behaviour\n${behaviour}\n`;
}

const FILES: Readonly<Record<string, string>> = {
  [REQUEST]: "---\nformat: 1\nid: REQ-010\ntype: feature\ntitle: Demo\nwave: W2\ncomponents: [kernel]\n---\n## Need\nA need.\n",
  [S1]: story("S-1", "It works."),
  [S2]: story("S-2", "It works too."),
};

/** The first story's file edited after its gate. */
const EDITED: Readonly<Record<string, string>> = { ...FILES, [S1]: story("S-1", "It works, and more.") };

function absolute(files: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, text]) => [`${ROOT}/${path}`, text]));
}

/** A passing specs gate record of `target` over the request file and the story's own file, as they were in `FILES`. */
function specsGate(target: string, storyPath: string): GateRecord {
  const fingerprints = { [REQUEST]: fingerprintText(FILES[REQUEST] ?? ""), [storyPath]: fingerprintText(FILES[storyPath] ?? "") };
  return { at: AT, level: "L1", stage: "specs", target, result: "pass", problems: [], fingerprints, overridden: false };
}

const RECORDS: readonly GateRecord[] = [specsGate("REQ-010/S-1", S1), specsGate("REQ-010/S-2", S2)];

async function check(state: LotState, records: readonly GateRecord[] = RECORDS): Promise<readonly Problem[]> {
  const fs = memoryFs(absolute(EDITED));
  const gates = [];
  for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) {
    gates.push({ story: target, state, status: await gateStatus(records, target, ROOT, fs) });
  }
  return docInvariants({ files: {}, lists: {}, commands: [], gates, plans: [] });
}

describe("gate freshness", () => {
  it("REQ-044/S-6/AC-2 a specified request reports the story edited after its specs gate", async () => {
    const problems = await check("specified");

    expect(problems.map((problem) => problem.code)).toEqual(["EXIT_GATE_STALE"]);
    expect(JSON.stringify(problems)).toContain("REQ-010/S-1");
    expect(JSON.stringify(problems)).not.toContain("REQ-010/S-2");
  });

  it("REQ-044/S-6/AC-2 a merged, built or pr_open request reports no stale specs gate", async () => {
    for (const state of ["merged", "built", "pr_open"] as const) {
      expect.soft(await check(state), state).toEqual([]);
    }
  });

  it("REQ-044/S-6/AC-2 a building request reports a story with no passing specs gate", async () => {
    const failed: GateRecord = { ...specsGate("REQ-010/S-2", S2), result: "fail" };
    const problems = await check("building", [specsGate("REQ-010/S-1", S1), failed]);

    expect(problems.map((problem) => problem.code)).toEqual(["EXIT_GATE_STALE", "EXIT_GATE_STALE"]);
    expect(JSON.stringify(problems)).toContain("REQ-010/S-1");
    expect(JSON.stringify(problems)).toContain("REQ-010/S-2");
  });

  it("REQ-044/S-6/AC-2 an architecture edited after its gate is reported for its request", async () => {
    const plan = `${REQ}/architecture.md`;
    const record: GateRecord = { ...specsGate("REQ-010", REQUEST), stage: "architecture", fingerprints: { [REQUEST]: fingerprintText(FILES[REQUEST] ?? ""), [plan]: fingerprintText("# Plan\n") } };
    const reported = async (text: string): Promise<readonly Problem[]> => {
      const status = await gateStatus([record], "REQ-010", ROOT, memoryFs(absolute({ ...FILES, [plan]: text })));
      return docInvariants({ files: {}, lists: {}, commands: [], gates: [], plans: [{ request: "REQ-010", status }] });
    };

    expect(await reported("# Plan\n")).toEqual([]);
    expect(await reported("# Plan\nMore.\n")).toEqual([expect.objectContaining({ code: "EXIT_GATE_STALE", path: "REQ-010", message: expect.stringContaining("architecture gate") as string })]);
  });
});
