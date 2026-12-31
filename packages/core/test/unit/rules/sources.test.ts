import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { sourceProblems } from "../../../src/rules/sources.ts";

interface Entry {
  readonly origin: "checkout" | "main";
  readonly name: string;
  readonly kind: "file" | "folder" | "link" | "other";
}

interface Facts {
  readonly path: string;
  readonly exists: boolean;
  readonly links: readonly string[];
  readonly topLevel: string | null;
  readonly gitDir: string | null;
  readonly commonDir: string | null;
  readonly entries: readonly Entry[];
}

const PATH = "/work/one";
const GIT = `${PATH}/.git`;
const ENTRIES: readonly Entry[] = (["checkout", "main"] as const).flatMap((origin): Entry[] => [
  { origin, name: "steps.jsonl", kind: "file" },
  { origin, name: "runs.jsonl", kind: "file" },
  { origin, name: "raw", kind: "folder" },
]);
const SOUND: Facts = { path: PATH, exists: true, links: [], topLevel: PATH, gitDir: GIT, commonDir: GIT, entries: ENTRIES };

function codes(change: Partial<Facts>): string[] {
  return sourceProblems({ ...SOUND, ...change }).map((problem: Problem) => problem.code);
}

/** The sound facts whose entry of this origin and name is replaced, or added when there is none. */
function withEntry(entry: Entry): Partial<Facts> {
  return { entries: [...ENTRIES.filter(({ origin, name }) => origin !== entry.origin || name !== entry.name), entry] };
}

describe("REQ-059/S-4 sourceProblems", () => {
  it("REQ-059/S-4/AC-1 a sound checkout gives no problem, whatever its folder's name and whichever kinds have a file", () => {
    expect(sourceProblems(SOUND)).toEqual([]);
    expect(codes({ entries: [] })).toEqual([]);
    const kinds = ["amendments", "corrections", "gates", "overrides", "questions", "runs", "steps", "times"];
    expect(codes({ entries: kinds.map((kind): Entry => ({ origin: "main", name: `${kind}.jsonl`, kind: "file" })) })).toEqual([]);
    const path = "/work/factory.worktrees/REQ-010-S-1";
    expect(codes({ path, topLevel: path, gitDir: `${path}/.git`, commonDir: `${path}/.git` })).toEqual([]);
  });

  it("REQ-059/S-4/AC-1 a checkout that is missing, linked, below the top or a worktree is refused", () => {
    expect(codes({ exists: false, topLevel: null, gitDir: null, commonDir: null, entries: [] })).toEqual(["SOURCE_MISSING"]);
    expect(codes({ topLevel: null, gitDir: null, commonDir: null, entries: [] }), "a folder that is not a git checkout").toEqual(["SOURCE_MISSING"]);
    expect(codes({ links: [`${PATH}/.factory/state`] })).toEqual(["SOURCE_LINK"]);
    expect(codes({ topLevel: "/work" })).toEqual(["SOURCE_NOT_TOP"]);
    expect(codes({ gitDir: "/work/main/.git/worktrees/one", commonDir: "/work/main/.git" })).toEqual(["SOURCE_WORKTREE"]);
  });

  it("REQ-059/S-4/AC-1 an entry that is not a known record file nor the folder raw is refused by its name, on disk and at main", () => {
    const unknown: readonly Omit<Entry, "origin">[] = [
      { name: "notes.txt", kind: "file" },
      { name: ".DS_Store", kind: "file" },
      { name: "events.jsonl", kind: "file" },
      { name: "Steps.jsonl", kind: "file" },
      { name: "steps.jsonl.bak", kind: "file" },
      { name: "steps", kind: "file" },
      { name: "steps.jsonl", kind: "folder" },
      { name: "steps.jsonl", kind: "other" },
      { name: "raw", kind: "file" },
      { name: "archive", kind: "folder" },
    ];
    for (const origin of ["checkout", "main"] as const) {
      for (const item of unknown) {
        const label = `${origin} ${item.kind} ${item.name}`;
        const problems = sourceProblems({ ...SOUND, ...withEntry({ origin, ...item }) });
        expect(problems.map((problem: Problem) => problem.code), label).toEqual(["STATE_FILE_UNKNOWN"]);
        expect(problems[0]?.message, label).toContain(item.name);
      }
      for (const name of ["steps.jsonl", "raw"]) {
        expect(codes(withEntry({ origin, name, kind: "link" })), `${origin} link ${name}`).toContain("SOURCE_LINK");
      }
    }
  });
});
