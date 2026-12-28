import { describe, expect, it } from "vitest";
import { recordJoinFault, sameChange } from "../../../src/check/review-join.ts";

type Change = Parameters<typeof sameChange>[0];
type FileChange = Change extends ReadonlyMap<string, infer File> ? File : never;

const SOURCE = "src/half.ts";
const RECORD = ".factory/state/gates.jsonl";
const IMAGE = "docs/half.png";

const code = (changes: Partial<FileChange> = {}): FileChange => ({ kind: "code", added: ["one", "two"], removed: ["old", "older"], other: null, ...changes });
const record = (...added: readonly string[]): FileChange => ({ kind: "record", added, removed: [], other: null });
const image = (id: string): FileChange => ({ kind: "document", added: [], removed: [], other: `100644 ${id.repeat(40)}` });
const change = (files: Readonly<Record<string, FileChange>>): Change => new Map(Object.entries(files));

const FIRST = { [SOURCE]: code(), [RECORD]: record('{"gate":"green"}') };

describe("REQ-069/S-1 the same change", () => {
  it("REQ-069/S-1/AC-1 finds the same change when it is equal, or when the lines of a record alone differ", () => {
    expect(sameChange(change(FIRST), change(structuredClone(FIRST)))).toBeUndefined();
    expect(sameChange(change(FIRST), change({ ...FIRST, [RECORD]: record('{"gate":"red"}', '{"gate":"green"}') }))).toBeUndefined();
    const withImage = { ...FIRST, [IMAGE]: image("a") };
    expect(sameChange(change(withImage), change({ ...withImage }))).toBeUndefined();
  });

  it("REQ-069/S-1/AC-1 names the file whose lines, kind or content differ, and the one that a side does not have", () => {
    const withImage = { ...FIRST, [IMAGE]: image("a") };
    const cases: readonly (readonly [name: string, before: Change, after: Change, path: string])[] = [
      ["one added line more", change(FIRST), change({ ...FIRST, [SOURCE]: code({ added: ["one", "two", "three"] }) }), SOURCE],
      ["one removed line less", change(FIRST), change({ ...FIRST, [SOURCE]: code({ removed: ["old"] }) }), SOURCE],
      ["two added lines in another order", change(FIRST), change({ ...FIRST, [SOURCE]: code({ added: ["two", "one"] }) }), SOURCE],
      ["two removed lines in another order", change(FIRST), change({ ...FIRST, [SOURCE]: code({ removed: ["older", "old"] }) }), SOURCE],
      ["one file more", change(FIRST), change({ ...FIRST, "src/third.ts": code() }), "src/third.ts"],
      ["one file less", change(FIRST), change({ [RECORD]: FIRST[RECORD] }), SOURCE],
      ["one record less", change(FIRST), change({ [SOURCE]: FIRST[SOURCE] }), RECORD],
      ["another kind", change(FIRST), change({ ...FIRST, [SOURCE]: code({ kind: "document" }) }), SOURCE],
      ["a record that is one no more", change(FIRST), change({ ...FIRST, [RECORD]: { ...FIRST[RECORD], kind: "code" } }), RECORD],
      ["a binary file with another content", change(withImage), change({ ...withImage, [IMAGE]: image("b") }), IMAGE],
    ];
    for (const [name, before, after, path] of cases) expect(sameChange(before, after), name).toContain(path);
  });

  it("REQ-069/S-1/AC-1 names the first of two files that differ", () => {
    const before = change({ "src/a.ts": code(), "src/b.ts": code(), "src/c.ts": code() });
    const fault = sameChange(before, change({ "src/a.ts": code(), "src/b.ts": code({ added: [] }), "src/c.ts": code({ added: [] }) }));
    expect(fault).toContain("src/b.ts");
    expect(fault).not.toContain("src/c.ts");
  });
});

describe("REQ-069/S-1 the lines of both sides", () => {
  const START = ['{"gate":"specs"}', '{"gate":"red"}'];
  const SHARED = '{"gate":"shared"}';
  const [SEPARATOR, OURS] = ['{"text":"a b"}', '{"gate":"ours"}'];
  const [RETURN, THEIRS] = ['{"text":"c"}\r', '{"gate":"theirs"}'];

  const bytes = (lines: readonly string[]): Uint8Array => Buffer.from(lines.map((line) => `${line}\n`).join(""));
  const ours = bytes([...START, SHARED, SEPARATOR, OURS]);
  const theirs = bytes([...START, SHARED, RETURN, THEIRS]);
  /** Lines 1 to 7. */
  const JOINED = [...START, SHARED, SEPARATOR, OURS, RETURN, THEIRS];
  const fault = (joined: readonly string[]): string | undefined => recordJoinFault(ours, theirs, bytes(joined));

  it("REQ-069/S-1/AC-2 accepts the lines of both sides, one side after the other or mixed, and a file that one side alone has", () => {
    expect(fault(JOINED)).toBeUndefined();
    expect(fault([...START, SHARED, RETURN, SEPARATOR, THEIRS, OURS])).toBeUndefined();
    expect(recordJoinFault(ours, undefined, ours)).toBeUndefined();
    expect(recordJoinFault(undefined, theirs, theirs)).toBeUndefined();
  });

  it("REQ-069/S-1/AC-2 says why another file is refused, with the first wrong line or the lost one", () => {
    const without = (line: string): string[] => JOINED.filter((item) => item !== line);
    const cases: readonly (readonly [name: string, joined: readonly string[], reason: RegExp, place: RegExp])[] = [
      ["a line changed", JOINED.map((line) => (line === THEIRS ? '{"gate":"other"}' : line)), /changed|added|lost/, /\b7\b|"theirs"/],
      ["a line removed", without(OURS), /lost/, /"ours"/],
      ["a line of both sides removed", without(SHARED), /lost/, /"shared"/],
      ["a line added", [...JOINED, '{"gate":"more"}'], /added/, /\b8\b/],
      ["a line doubled", [...JOINED, OURS], /doubled/, /\b8\b/],
      ["the shared line of each side", [...JOINED, SHARED], /doubled/, /\b8\b/],
      ["two lines of one side swapped", [...START, SHARED, OURS, SEPARATOR, RETURN, THEIRS], /order/, /\b[45]\b/],
      ["a conflict marker", [...START, "<<<<<<< ours", ...JOINED.slice(2)], /added/, /\b3\b/],
    ];
    for (const [name, joined, reason, place] of cases) {
      expect(fault(joined), name).toMatch(reason);
      expect(fault(joined), name).toMatch(place);
    }
    const cut = recordJoinFault(ours, theirs, bytes(JOINED).slice(0, -1));
    expect(cut).toMatch(/line feed/);
    expect(cut).toMatch(/\b7\b/);
  });

  it("REQ-069/S-1/AC-2 compares bytes: neither a lost carriage return nor another byte that is not UTF-8 passes", () => {
    expect(fault(JOINED.map((line) => line.replaceAll("\r", "")))).toBeDefined();
    const latin = (line: string): Uint8Array => Buffer.from(`${line}\n`, "latin1");
    expect(recordJoinFault(latin("þ"), undefined, latin("þ"))).toBeUndefined();
    expect(recordJoinFault(latin("þ"), undefined, latin("ÿ"))).toBeDefined();
  });

  it("REQ-069/S-1/AC-2 keeps as many copies of a line as the side that has more of them", () => {
    const twice = bytes([SHARED, SHARED]);
    expect(recordJoinFault(twice, bytes([SHARED]), twice)).toBeUndefined();
    expect(recordJoinFault(twice, bytes([SHARED]), bytes([SHARED]))).toMatch(/lost/);
    expect(recordJoinFault(twice, twice, bytes([SHARED, SHARED, SHARED]))).toMatch(/doubled/);
  });

  it("REQ-069/S-1/AC-2 names the first line out of order, also when a line is there twice or when both sides are turned round", () => {
    const letters = (text: string): Uint8Array => bytes(text.split(" "));
    const doubled = recordJoinFault(letters("A B A C"), undefined, letters("A A B C"));
    const turned = recordJoinFault(letters("a b"), letters("c d"), letters("d c b a"));
    expect([doubled, turned]).toEqual([expect.stringMatching(/\b[23]\b.*order/), expect.stringMatching(/\b[12]\b.*order/)]);
  });
});
