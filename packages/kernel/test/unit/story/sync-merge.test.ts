import { describe, expect, it } from "vitest";
import { mergedRecords, mergeRecords, planSync } from "../../../src/story/sync.ts";

const STEPS = ".factory/state/steps.jsonl";
const CHECKLIST = ".factory/requests/REQ-010/checklists/build-S-1.yaml";
const A = '{"at":"2026-12-12T10:00:00Z","n":"a"}';
const B = '{"at":"2026-12-12T10:02:00Z","n":"b"}';
const C = '{"at":"2026-12-12T10:01:00Z","n":"c"}';
const X = "format: 1\nstage: build\ntarget: REQ-010/S-1\n";
const Y = "format: 1\nstage: build\ntarget: REQ-010/S-2\n";

function text(...lines: readonly string[]): string {
  return lines.map((line) => line + "\n").join("");
}

function problems(local: Readonly<Record<string, string>>, remote: Readonly<Record<string, string | undefined>>): string[] {
  const plan: unknown = planSync({ local, remote });
  const list = (Array.isArray(plan) ? plan : (plan as { problems: readonly unknown[] }).problems) as readonly {
    code: string;
    path?: string;
    file?: string;
  }[];
  return list.map((item) => `${item.code} ${item.path ?? item.file ?? ""}`);
}

describe("REQ-020/S-4 merge of extended records", () => {
  it("REQ-020/S-4/AC-1 gives the text of main, then the local lines, each line once", () => {
    expect(mergeRecords(text(A, C), text(A, B))).toBe(text(A, B, C));
  });

  it("REQ-020/S-4/AC-1 keeps main's order first for records with the same time", () => {
    const local = '{"at":"2026-12-12T10:01:00Z","n":"l"}';
    const remote = '{"at":"2026-12-12T10:01:00Z","n":"r"}';
    expect(mergeRecords(text(A, local), text(A, remote))).toBe(text(A, remote, local));
  });

  it("REQ-020/S-4/AC-1 gives no text when a line has no at", () => {
    const merged = mergeRecords(text(A, C, '{"n":"d"}'), text(A, B));
    expect([undefined, null]).toContain(merged);
  });

  it("REQ-020/S-4/AC-2 reports the differing checklist but not the extended records", () => {
    const found = problems({ [STEPS]: text(A, C), [CHECKLIST]: X }, { [STEPS]: text(A, B), [CHECKLIST]: Y });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^STATE_DIVERGED /);
    expect(found[0]).toContain(CHECKLIST);
  });

  it("REQ-020/S-4/AC-3 decides which records files are merged, with their text and local count", () => {
    const gates = ".factory/state/gates.jsonl";
    const extended = ".factory/state/runs.jsonl";
    const added = ".factory/state/new.jsonl";
    const plain = ".factory/state/plain.jsonl";
    const D = '{"at":"2026-12-12T10:03:00Z","n":"d"}';
    const local = { [gates]: text(A, C, D), [extended]: text(A), [added]: text(A), [plain]: text('{"n":"x"}'), [CHECKLIST]: X };
    const remote = { [gates]: text(A, B), [extended]: text(A, B), [added]: undefined, [plain]: text('{"n":"y"}'), [CHECKLIST]: Y };
    expect(mergedRecords(local, remote)).toEqual([{ path: gates, local: 2, text: text(A, B, C, D) }]);
  });
});

describe("REQ-074/S-6 the union keeps the order of main", () => {
  it("REQ-074/S-6/AC-6 gives the bytes of main, then the local lines in their order, each once, and a second union changes nothing", () => {
    const at = (time: string, note: string): string => JSON.stringify({ at: `2026-12-12T${time}Z`, note });
    // The times of main are not in order, and one of its lines holds U+2028, which ends no line.
    const shared = [at("10:05:00", "late"), at("10:01:00", "early"), `{"at":"2026-12-12T10:03:00Z","note":"one\u2028two"}`];
    const main = text(...shared, at("10:02:00", "main only"));
    const own = [at("10:09:00", "own, last of all"), at("09:00:00", "own, first of all")];
    const local = text(...shared, ...own);

    const merged = mergeRecords(local, main);

    expect(merged).toBe(main + text(...own));
    expect(mergeRecords(merged ?? "", main)).toBe(merged);
    expect(mergeRecords(local, merged ?? "")).toBe(merged);
    for (const line of ["[1]", '"text"', '{"at":1}', '{"note":"no time"}', "{"]) {
      expect([undefined, null], line).toContain(mergeRecords(local + text(line), main));
      expect([undefined, null], line).toContain(mergeRecords(local, main + text(line)));
    }
  });
});

describe("a record with a character that other tools read as an end of line", () => {
  it("stays one line, byte for byte, on the local side and on the remote side", () => {
    const local = '{"at":"2026-12-12T10:03:00Z","n":"local\u2028one\u0085two"}';
    const remote = '{"at":"2026-12-12T10:04:00Z","n":"remote\u2028one\u0085two"}';
    const merged = mergeRecords(text(A, local), text(A, remote));
    expect(merged).toBe(text(A, remote, local));
    expect(Buffer.from(merged ?? "").equals(Buffer.from(`${A}\n${remote}\n${local}\n`))).toBe(true);
  });
});
