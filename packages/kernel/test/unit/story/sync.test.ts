import { describe, expect, it } from "vitest";
import { planSync } from "../../../src/story/sync.ts";

const STEPS = ".factory/state/steps.jsonl";
const CHECKLIST = ".factory/requests/REQ-010/checklists/build-S-1.yaml";
const A = '{"step":"a"}\n';
const B = '{"step":"b"}\n';
const C = '{"step":"c"}\n';
const D = '{"step":"d"}\n';
const X = "format: 1\nstage: build\ntarget: REQ-010/S-1\n";
const Y = "format: 1\nstage: build\ntarget: REQ-010/S-2\n";

const local = { [STEPS]: A + B + C, [CHECKLIST]: X };

function problems(remote: Readonly<Record<string, string | undefined>>): string[] {
  const plan: unknown = planSync({ local, remote });
  const list = (Array.isArray(plan) ? plan : (plan as { problems: readonly unknown[] }).problems) as readonly {
    code: string;
    message: string;
    path?: string;
    file?: string;
  }[];
  return list.map((item) => `${item.code} ${item.path ?? item.file ?? ""} ${item.message}`);
}

describe("REQ-006/S-7 state sync plan", () => {
  it("REQ-006/S-7/AC-1 accepts local records that extend the committed ones", () => {
    expect(problems({ [STEPS]: A + B, [CHECKLIST]: X })).toEqual([]);
    expect(problems({ [STEPS]: undefined, [CHECKLIST]: undefined })).toEqual([]);
  });

  it("REQ-006/S-7/AC-1 reports a diverged state file, naming it", () => {
    const steps = problems({ [STEPS]: A + D, [CHECKLIST]: X });
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatch(/^STATE_DIVERGED /);
    expect(steps[0]).toContain(STEPS);
    const checklist = problems({ [STEPS]: A + B + C, [CHECKLIST]: Y });
    expect(checklist).toHaveLength(1);
    expect(checklist[0]).toMatch(/^STATE_DIVERGED /);
    expect(checklist[0]).toContain(CHECKLIST);
  });
});
