import { describe, expect, it } from "vitest";
import { planSync } from "../../../src/story/sync.ts";

const GATES = ".factory/state/gates.jsonl";
const A = '{"gate":"a"}\n';
const B = '{"gate":"b"}\n';
const C = '{"gate":"c"}\n';

function problems(local: Readonly<Record<string, string>>, remote: Readonly<Record<string, string | undefined>>): string[] {
  const plan: unknown = planSync({ local, remote });
  const list = (Array.isArray(plan) ? plan : (plan as { problems: readonly unknown[] }).problems) as readonly {
    code: string;
    path?: string;
    file?: string;
  }[];
  return list.map((item) => `${item.code} ${item.path ?? item.file ?? ""}`);
}

describe("REQ-016/S-3 state sync plan over extended records", () => {
  it("REQ-016/S-3/AC-5 accepts local records that the target extends", () => {
    expect(problems({ [GATES]: A }, { [GATES]: A + B + C })).toEqual([]);
  });
});
