import { describe, expect, it } from "vitest";
import { footprintKey, footprintOf, overlapOf, parallelGroups } from "../../../src/story/footprint.ts";
import { storyOrder } from "../../../src/story/order.ts";

type Footprint = { readonly known: true; readonly files: readonly string[] } | { readonly known: false; readonly why: readonly string[] };

type Overlap =
  | { readonly kind: "unknown"; readonly why: readonly string[] }
  | { readonly kind: "files"; readonly files: readonly string[] }
  | { readonly kind: "none" };

interface Problem {
  readonly code: string;
  readonly message: string;
}

interface Groups {
  readonly groups: readonly (readonly string[])[];
  readonly problems: readonly Problem[];
}

function key(path: string): string | undefined {
  return footprintKey(path);
}

function footprint(stories: { id: string; predictedFiles: string[] | undefined }[]): Footprint {
  return footprintOf(stories);
}

function overlap(a: Footprint, b: Footprint): Overlap {
  return overlapOf(a, b);
}

function groups(stories: { id: string; dependsOn: string[] }[]): Groups {
  return parallelGroups(stories);
}

function known(files: string[]): Footprint {
  return { known: true, files };
}

function unknown(why: string[]): Footprint {
  return { known: false, why };
}

const LONG_512 = `${"a/".repeat(253)}xyz.ts`;
const LONG_513 = `${"a/".repeat(253)}xyzz.ts`;

describe("REQ-033/S-1 the footprint of a request, the overlap of two and the parallel groups", () => {
  it("REQ-033/S-1/AC-1 folds case and Unicode form of a plain path into one key", () => {
    const nfc = "packages/kernel/src/Étude.ts";
    const nfd = "packages/kernel/src/Étude.ts";
    expect(nfc).not.toBe(nfd);
    expect(key("src/a.ts")).toBe("src/a.ts");
    expect(key("Src/A.ts")).toBe("src/a.ts");
    expect(key(nfc)).toBe("packages/kernel/src/étude.ts");
    expect(key(nfd)).toBe("packages/kernel/src/étude.ts");
    expect(key("a")).toBe("a");
  });

  it("REQ-033/S-1/AC-1 a path of 512 code units has a key, one of 513 has none", () => {
    expect(LONG_512.length).toBe(512);
    expect(LONG_513.length).toBe(513);
    expect(key(LONG_512)).toBe(LONG_512.toLowerCase());
    expect(key(LONG_513)).toBeUndefined();
  });

  it("REQ-033/S-1/AC-1 refuses a key to every odd string: empty, absolute, leaving, dotted, empty segment, slash-ended, backslash, glob, control", () => {
    const odd = ["", "/etc/hosts", "../x.ts", "./a.ts", "a/../b.ts", "a//b.ts", "src/", "src\\a.ts", "src/*.ts", "src/{a,b}.ts", "src/a[1].ts", "src/a\tb.ts"];
    for (const path of odd) {
      expect(key(path), JSON.stringify(path)).toBeUndefined();
    }
  });

  it("REQ-033/S-1/AC-2 gives the folded files of every story without duplicates", () => {
    expect(
      footprint([
        { id: "S-1", predictedFiles: ["src/a.ts", "Src/B.ts"] },
        { id: "S-2", predictedFiles: ["src/b.ts", "src/c.ts"] },
      ]),
    ).toEqual({ known: true, files: ["src/a.ts", "src/b.ts", "src/c.ts"] });
  });

  it("REQ-033/S-1/AC-2 sorts the files by code unit, not by locale", () => {
    expect(footprint([{ id: "S-1", predictedFiles: ["src/a_b.ts", "src/a.ts", "src/a-b.ts"] }])).toEqual({
      known: true,
      files: ["src/a-b.ts", "src/a.ts", "src/a_b.ts"],
    });
  });

  it("REQ-033/S-1/AC-3 a story with no predicted files makes the footprint unknown", () => {
    const why = { known: false, why: ["S-2 predicts no files"] };
    expect(
      footprint([
        { id: "S-1", predictedFiles: ["src/a.ts"] },
        { id: "S-2", predictedFiles: undefined },
      ]),
    ).toEqual(why);
    expect(
      footprint([
        { id: "S-1", predictedFiles: ["src/a.ts"] },
        { id: "S-2", predictedFiles: [] },
      ]),
    ).toEqual(why);
  });

  it("REQ-033/S-1/AC-3 every odd path is a reason, and a plain one does not excuse them", () => {
    expect(
      footprint([
        { id: "S-1", predictedFiles: ["src/a.ts"] },
        { id: "S-2", predictedFiles: ["../x.ts", "src/c.ts", "src/*.ts"] },
      ]),
    ).toEqual({ known: false, why: ["S-2 predicts an odd path: ../x.ts", "S-2 predicts an odd path: src/*.ts"] });
  });

  it("REQ-033/S-1/AC-3 an empty list of stories is unknown", () => {
    expect(footprint([])).toEqual({ known: false, why: ["no stories"] });
  });

  it("REQ-033/S-1/AC-4 shared files and a folder holding a file overlap, in both orders", () => {
    const pairs: [Footprint, Footprint, Overlap][] = [
      [known(["src/a.ts", "src/b.ts"]), known(["src/b.ts", "src/c.ts"]), { kind: "files", files: ["src/b.ts"] }],
      [
        known(["packages/kernel/src/story"]),
        known(["packages/kernel/src/story/order.ts", "packages/kernel/src/loop/run.ts"]),
        { kind: "files", files: ["packages/kernel/src/story/order.ts"] },
      ],
    ];
    for (const [a, b, expected] of pairs) {
      expect(overlap(a, b)).toEqual(expected);
      expect(overlap(b, a)).toEqual(expected);
    }
  });

  it("REQ-033/S-1/AC-4 disjoint files and a prefix not ending on a slash do not overlap, in both orders", () => {
    const pairs: [Footprint, Footprint][] = [
      [known(["src/a.ts"]), known(["src/z.ts"])],
      [known(["src/a"]), known(["src/a.ts", "src/ab/c.ts"])],
    ];
    for (const [a, b] of pairs) {
      expect(overlap(a, b)).toEqual({ kind: "none" });
      expect(overlap(b, a)).toEqual({ kind: "none" });
    }
  });

  it("REQ-033/S-1/AC-5 a known footprint and an unknown one overlap with the bare reason, in both orders", () => {
    const a = known(["src/a.ts"]);
    const b = unknown(["no stories"]);
    expect(overlap(a, b)).toEqual({ kind: "unknown", why: ["no stories"] });
    expect(overlap(b, a)).toEqual({ kind: "unknown", why: ["no stories"] });
  });

  it("REQ-033/S-1/AC-5 two unknown footprints overlap with both reasons, prefixed a and b", () => {
    expect(overlap(unknown(["no stories"]), unknown(["S-1 predicts no files"]))).toEqual({
      kind: "unknown",
      why: ["a: no stories", "b: S-1 predicts no files"],
    });
  });

  const layered = [
    { id: "S-1", dependsOn: [] },
    { id: "S-2", dependsOn: ["S-1"] },
    { id: "S-3", dependsOn: ["S-1"] },
    { id: "S-4", dependsOn: ["S-2", "S-3"] },
    { id: "S-5", dependsOn: [] },
  ];

  it("REQ-033/S-1/AC-6 the groups are the layers of Depends on and agree with storyOrder", () => {
    const result = groups(layered);
    expect(result.groups).toEqual([["S-1", "S-5"], ["S-2", "S-3"], ["S-4"]]);
    expect(result.problems).toEqual([]);
    const flat = result.groups.flat();
    expect([...flat].sort()).toEqual([...storyOrder(layered).order].sort());
    for (const story of layered) {
      for (const dep of story.dependsOn) {
        expect(flat.indexOf(dep), `${dep} before ${story.id}`).toBeLessThan(flat.indexOf(story.id));
      }
    }
  });

  it("REQ-033/S-1/AC-6 a cycle and a story depending on it are in no group and the cycle is a problem", () => {
    const result = groups([
      ...layered,
      { id: "S-6", dependsOn: ["S-7"] },
      { id: "S-7", dependsOn: ["S-6"] },
      { id: "S-8", dependsOn: ["S-6"] },
    ]);
    expect(result.groups).toEqual([["S-1", "S-5"], ["S-2", "S-3"], ["S-4"]]);
    expect(result.problems.map((p) => p.code)).toEqual(["STORY_CYCLE"]);
    expect(result.problems.map((p) => p.message)).toEqual(["stories depend on each other in a cycle: S-6, S-7"]);
  });

  it("REQ-033/S-1/AC-6 a dependency on a story that is not in the request is a problem", () => {
    const result = groups([{ id: "S-9", dependsOn: ["S-99"] }]);
    expect(result.groups).toEqual([["S-9"]]);
    expect(result.problems.map((p) => p.code)).toEqual(["DEPENDENCY_UNKNOWN"]);
    expect(result.problems.map((p) => p.message)).toEqual(["S-9 depends on S-99, which is not a story of the request"]);
  });

  it("REQ-033/S-1/AC-6 inside a group the stories are in story-number order, not in placement order", () => {
    const result = groups([
      { id: "S-1", dependsOn: [] },
      { id: "S-2", dependsOn: ["S-5"] },
      { id: "S-3", dependsOn: ["S-1"] },
      { id: "S-5", dependsOn: [] },
    ]);
    expect(result.groups).toEqual([["S-1", "S-5"], ["S-2", "S-3"]]);
    expect(result.problems).toEqual([]);
  });
});
