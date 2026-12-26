import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildCopy, type Content, copyChange, keepCheckouts } from "../../../src/rules/copy.ts";

interface Checkout {
  readonly path: string;
  readonly project: string;
  readonly mainBranch: string;
  readonly mainCommit: string;
  readonly allow: string | undefined;
}

interface Line {
  readonly sha256: string;
  readonly text: string;
  readonly line: number;
  readonly at: string;
  readonly level: string;
  readonly target: string | null;
}

interface SourceLines {
  readonly file: {
    readonly checkout: string;
    readonly project: string;
    readonly origin: "checkout" | "main";
    readonly kind: "steps" | "runs";
    readonly path: string;
    readonly size: number;
    readonly sha256: string;
  };
  readonly lines: readonly Line[];
}

interface Input {
  readonly checkouts: readonly Checkout[];
  readonly files: readonly SourceLines[];
}

interface Seen {
  readonly project: string;
  readonly kind: string;
  readonly text: string;
  readonly onMain: boolean;
  readonly sightings: readonly unknown[];
}

const AT = "2026-12-23T10:00:00.000Z";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function checkout(path: string, project: string): Checkout {
  return { path, project, mainBranch: "main", mainCommit: sha256(path).slice(0, 40), allow: undefined };
}

/** The lines of a file, numbered from 1; the text stands for the record, which `buildCopy` does not read. */
function file(from: Checkout, origin: "checkout" | "main", kind: "steps" | "runs", texts: readonly string[]): SourceLines {
  const lines = texts.map((text, index): Line => ({ sha256: sha256(text), text, line: index + 1, at: AT, level: "L1", target: `target of ${text}` }));
  const content = texts.map((text) => `${text}\n`).join("");
  const path = `${origin === "main" ? `${from.path}@origin/main:` : `${from.path}/`}.factory/state/${kind}.jsonl`;
  return { file: { checkout: from.path, project: from.project, origin, kind, path, size: content.length, sha256: sha256(content) }, lines };
}

const ONE = checkout("/work/one", "alpha");
const TWO = checkout("/work/two", "alpha");
const OTHER = checkout("/work/other", "beta");

const INPUT: Input = {
  checkouts: [TWO, OTHER, ONE],
  files: [
    file(TWO, "checkout", "steps", ["shared", "local"]),
    file(TWO, "main", "steps", ["on main", "shared"]),
    file(OTHER, "checkout", "steps", ["shared"]),
    file(ONE, "checkout", "steps", ["shared"]),
    file(ONE, "checkout", "runs", []),
  ],
};

/** The parts of a record that say where it was seen. */
function places(input: Input): unknown[] {
  return buildCopy(input).records.map((record: Seen) => ({ key: `${record.project}/${record.kind}/${record.text}`, onMain: record.onMain, sightings: record.sightings }));
}

describe("REQ-059/S-3 buildCopy and copyChange", () => {
  it("REQ-059/S-3/AC-3 a line is one record per project with a sighting per place, on main when a main file holds it", () => {
    const content = buildCopy(INPUT);
    expect(content.records[0]).toEqual({
      project: "alpha",
      kind: "steps",
      sha256: sha256("shared"),
      text: "shared",
      at: AT,
      level: "L1",
      target: "target of shared",
      onMain: true,
      sightings: [
        { checkout: "/work/two", origin: "checkout", line: 1 },
        { checkout: "/work/two", origin: "main", line: 2 },
        { checkout: "/work/one", origin: "checkout", line: 1 },
      ],
    });
    expect(places(INPUT).slice(1)).toEqual([
      { key: "alpha/steps/local", onMain: false, sightings: [{ checkout: "/work/two", origin: "checkout", line: 2 }] },
      { key: "alpha/steps/on main", onMain: true, sightings: [{ checkout: "/work/two", origin: "main", line: 1 }] },
      { key: "beta/steps/shared", onMain: false, sightings: [{ checkout: "/work/other", origin: "checkout", line: 1 }] },
    ]);

    const filesOf = (path: string): unknown[] =>
      INPUT.files.filter((item) => item.file.checkout === path).map(({ file: { origin, kind, size, sha256: hash } }) => ({ origin, kind, size, sha256: hash }));
    expect(content.checkouts).toEqual(
      [TWO, OTHER, ONE].map(({ path, project, mainBranch, mainCommit }) => ({ path, project, mainBranch, mainCommit, files: filesOf(path) })),
    );
    expect(content.checkouts[2]?.files, "an empty file is a source").toHaveLength(2);
  });

  it("REQ-059/S-3/AC-3 the epoch moves only when a held record is in no source", () => {
    const content = buildCopy(INPUT);
    const keys = [`alpha/steps/${sha256("shared")}`, `alpha/steps/${sha256("local")}`, `alpha/steps/${sha256("on main")}`, `beta/steps/${sha256("shared")}`];
    expect(copyChange([], content)).toEqual({ added: 4, removed: [], newEpoch: false });
    expect(copyChange(keys, content)).toEqual({ added: 0, removed: [], newEpoch: false });
    // The same line is held by alpha: for beta, under another kind, it is a record that no source holds.
    const gone = `beta/runs/${sha256("shared")}`;
    expect(copyChange([...keys, gone], content)).toEqual({ added: 0, removed: [gone], newEpoch: true });
    expect(copyChange([gone, ...keys.slice(1)], content)).toEqual({ added: 1, removed: [gone], newEpoch: true });
  });

  it("REQ-059/S-3/AC-3 a line twice in one file is one sighting at its first place, and another kind is another record", () => {
    const files = [file(ONE, "checkout", "steps", ["first", "again", "again"]), file(ONE, "checkout", "runs", ["again"])];
    expect(places({ checkouts: [ONE], files })).toEqual([
      { key: "alpha/steps/first", onMain: false, sightings: [{ checkout: "/work/one", origin: "checkout", line: 1 }] },
      { key: "alpha/steps/again", onMain: false, sightings: [{ checkout: "/work/one", origin: "checkout", line: 2 }] },
      { key: "alpha/runs/again", onMain: false, sightings: [{ checkout: "/work/one", origin: "checkout", line: 1 }] },
    ]);
  });
});

/** The content with its checkouts, files, records and sightings in one order, which `keepCheckouts` leaves open. */
function sorted({ checkouts, records }: Content): Content {
  const inOrder = <T>(items: readonly T[]): T[] => [...items].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return {
    checkouts: inOrder(checkouts.map((item) => ({ ...item, files: inOrder(item.files) }))),
    records: inOrder(records.map((item) => ({ ...item, sightings: inOrder(item.sightings) }))),
  };
}

describe("REQ-072/S-1 keepCheckouts", () => {
  const read = buildCopy({ checkouts: [ONE], files: [file(ONE, "checkout", "steps", ["shared", "of one"])] });

  it("REQ-072/S-1/AC-4 a record in the content read and in the content held is there once with both sightings", () => {
    const held = buildCopy({ checkouts: [TWO], files: [file(TWO, "main", "steps", ["of two", "shared"])] });
    const joined = sorted(keepCheckouts(read, held));
    const seen = joined.records.map(({ text, onMain, sightings }) => ({ text, onMain, sightings }));
    expect(seen).toHaveLength(3);
    expect(seen).toContainEqual({
      text: "shared",
      onMain: true,
      sightings: [
        { checkout: "/work/one", origin: "checkout", line: 1 },
        { checkout: "/work/two", origin: "main", line: 2 },
      ],
    });
    expect(seen).toContainEqual({ text: "of one", onMain: false, sightings: [{ checkout: "/work/one", origin: "checkout", line: 2 }] });
    expect(seen).toContainEqual({ text: "of two", onMain: true, sightings: [{ checkout: "/work/two", origin: "main", line: 1 }] });
    expect(joined.checkouts).toEqual([...read.checkouts, ...held.checkouts]);
  });

  it("REQ-072/S-1/AC-4 with no broken checkout the content read is unchanged", () => {
    const whole = buildCopy(INPUT);
    expect(keepCheckouts(whole, { checkouts: [], records: [] })).toEqual(whole);
  });

  it("REQ-072/S-1/AC-4 the same line of another project or kind stays another record", () => {
    const held = buildCopy({ checkouts: [OTHER, TWO], files: [file(OTHER, "checkout", "steps", ["shared"]), file(TWO, "checkout", "runs", ["shared"])] });
    expect(sorted(keepCheckouts(read, held))).toEqual(sorted({ checkouts: [...read.checkouts, ...held.checkouts], records: [...read.records, ...held.records] }));
  });
});
