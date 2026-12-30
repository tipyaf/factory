import { describe, expect, it } from "vitest";
import { coverNext, hasCode, reviewKind } from "../../../src/check/review-round.ts";
import { CRITERION, goResult, reviewEnvelope, reviewRecord, STORY_FILE, TEST_FILE, type Json } from "../../support/review-file.ts";

const SOURCE_FILE = "packages/kernel/src/math.ts";
const GUIDE_FILE = "docs/guide.md";
/** A document that round 1 added. */
const NOTES_FILE = "docs/notes.md";
const NEW_FILE = "docs/new.md";
const RECORD_FILE = ".factory/state/steps.jsonl";
/** A file at the root of the repository whose path has the form of a criterion. */
const CRITERION_LIKE_FILE = "REQ-010/S-2/AC-1";

interface ChangedFile {
  readonly path: string;
  readonly kind: string;
  readonly change: string;
}

interface Cover {
  readonly changed_files: readonly ChangedFile[];
  readonly files_to_cover: readonly string[];
}

interface Texts {
  readonly base: string | null;
  readonly head: string | null;
  readonly last_base: string | null;
  readonly last_head: string | null;
}

const text = (name: string): string => `100644 ${name}`;
const [BASE, HEAD, OTHER] = [text("base"), text("head"), text("other")];
/** A file of round 1 that nothing touched since. */
const SAME: Texts = { base: BASE, head: HEAD, last_base: BASE, last_head: HEAD };
const ADDED: Texts = { ...SAME, base: null, last_base: null };

const LAST_TEXTS: Readonly<Record<string, Texts>> = {
  [SOURCE_FILE]: SAME,
  [GUIDE_FILE]: SAME,
  [NOTES_FILE]: ADDED,
  [STORY_FILE]: SAME,
  [TEST_FILE]: SAME,
  [RECORD_FILE]: SAME,
};
const LAST_CHANGED: readonly ChangedFile[] = [
  { path: SOURCE_FILE, kind: "code", change: "modified" },
  { path: GUIDE_FILE, kind: "document", change: "modified" },
  { path: NOTES_FILE, kind: "document", change: "added" },
  { path: STORY_FILE, kind: "document", change: "modified" },
  { path: TEST_FILE, kind: "code", change: "modified" },
  { path: RECORD_FILE, kind: "record", change: "modified" },
];
const LAST_COVER = [SOURCE_FILE, GUIDE_FILE, NOTES_FILE, STORY_FILE, TEST_FILE];

const kindOf = (path: string): string => LAST_CHANGED.find((file) => file.path === path)?.kind ?? "document";

/** The changed files as S-1 computes them: those whose text differs between the merge base and the head of now. */
function changedNow(texts: Readonly<Record<string, Texts>>): ChangedFile[] {
  return Object.entries(texts)
    .filter(([, { base, head }]) => base !== head)
    .map(([path, { base, head }]) => ({ path, kind: kindOf(path), change: base === null ? "added" : head === null ? "deleted" : "modified" }));
}

/** A record; `result` and `finished` say what its session left out. */
function lastRecord({ envelope = {}, result = {}, finished = true }: { readonly envelope?: Json; readonly result?: Json; readonly finished?: boolean } = {}): Json {
  const seen = { finished, not_seen: result["not_seen"] ?? [], not_displayed: [] };
  return reviewRecord({
    envelope: reviewEnvelope({ changed_files: LAST_CHANGED, files_to_cover: LAST_COVER, targets: [CRITERION, TEST_FILE], ...envelope }),
    result: goResult({ verdict: "NO-GO", unfinished: !finished, ...result }),
    seen,
  });
}

function covered(moved: Readonly<Record<string, Texts>>, last: Json = lastRecord()): Cover {
  const texts = { ...LAST_TEXTS, ...moved };
  const input: object = { changed: changedNow(texts), last, texts: new Map(Object.entries(texts)) };
  return coverNext(input as Parameters<typeof coverNext>[0]);
}

const sorted = (paths: readonly string[]): string[] => [...paths].sort();
const byPath = (files: readonly ChangedFile[]): ChangedFile[] => [...files].sort((left, right) => (left.path < right.path ? -1 : 1));

/** Expects `cover` as the files to cover, and no changed file beyond those of now and the `reverted` ones. */
function expectCover(name: string, moved: Readonly<Record<string, Texts>>, cover: readonly string[], reverted: readonly ChangedFile[] = [], last: Json = lastRecord()): void {
  const answer = covered(moved, last);
  expect(sorted(answer.files_to_cover), name).toEqual(sorted(cover));
  expect(byPath(answer.changed_files), name).toEqual(byPath([...changedNow({ ...LAST_TEXTS, ...moved }), ...reverted]));
}

describe("REQ-068/S-3 coverNext", () => {
  it("REQ-068/S-3/AC-1 gives the files whose text moved since the last record, and never a state record", () => {
    expectCover("nothing changed", {}, []);
    expectCover("a state record moved", { [RECORD_FILE]: { ...SAME, head: OTHER } }, []);
    expectCover("a state record put back", { [RECORD_FILE]: { ...SAME, head: BASE } }, []);
    expectCover("a document corrected", { [GUIDE_FILE]: { ...SAME, head: OTHER } }, [GUIDE_FILE]);
    expectCover("a file changed for the first time", { [NEW_FILE]: { ...SAME, last_head: BASE } }, [NEW_FILE]);
    expectCover("a file added for the first time", { [NEW_FILE]: { base: null, head: HEAD, last_base: null, last_head: null } }, [NEW_FILE]);
  });

  it("REQ-068/S-3/AC-1 gives as reverted, with the kind of the last record, a file put back or removed again", () => {
    const back = { ...SAME, head: BASE };
    expectCover("a document put back", { [GUIDE_FILE]: back }, [GUIDE_FILE], [{ path: GUIDE_FILE, kind: "document", change: "reverted" }]);
    expectCover("an added document removed", { [NOTES_FILE]: { ...ADDED, head: null } }, [NOTES_FILE], [{ path: NOTES_FILE, kind: "document", change: "reverted" }]);
    expectCover("a source file put back", { [SOURCE_FILE]: back }, [SOURCE_FILE], [{ path: SOURCE_FILE, kind: "code", change: "reverted" }]);

    // The kind is read from the record, not guessed from the path.
    const last = lastRecord({ envelope: { changed_files: [{ path: GUIDE_FILE, kind: "code", change: "modified" }] } });
    expectCover("a guide of kind code", { [GUIDE_FILE]: back }, [GUIDE_FILE], [{ path: GUIDE_FILE, kind: "code", change: "reverted" }], last);
  });

  it("REQ-068/S-3/AC-1 after a join of main, gives a file whose text moved in main and none that only came from main", () => {
    // The unrelated file is the same in the new merge base and in the head: it is no changed file.
    expectCover("main brings an unrelated source file", {}, []);
    expectCover("main took the text of the change", { [SOURCE_FILE]: { ...SAME, base: HEAD } }, []);
    expectCover("main changed the source file, the head kept its own text", { [SOURCE_FILE]: { ...SAME, base: OTHER } }, [SOURCE_FILE]);
    // The head had the text of the base for this file: only the join makes it a change, one that drops the work of main.
    expectCover("the join drops the work of main", { [NEW_FILE]: { base: OTHER, head: BASE, last_base: BASE, last_head: BASE } }, [NEW_FILE]);
  });

  it("REQ-068/S-3/AC-1 gives again on the same head what the last review left out", () => {
    const left = (result: Json, envelope: Json = {}): Json => lastRecord({ result, envelope });
    expectCover("a file not reviewed", {}, [GUIDE_FILE], [], left({ not_covered: [GUIDE_FILE] }));
    expectCover("a file never displayed", {}, [SOURCE_FILE], [], left({ not_seen: [SOURCE_FILE] }));
    expectCover("a file that a user let pass", {}, [NOTES_FILE], [], left({ verdict: "DECIDED-BY-USER", not_covered: [NOTES_FILE], decided_by_user: [NOTES_FILE] }));
    expectCover("a criterion left out", {}, [STORY_FILE], [], left({ not_covered: [CRITERION] }));
    expectCover("a test file left out as a target", {}, [TEST_FILE], [], left({ not_covered: [TEST_FILE] }));
    expectCover("the guarantees left out", {}, LAST_COVER, [], left({ not_covered: ["guarantees"] }));
    expectCover("a session that did not finish", {}, LAST_COVER, [], lastRecord({ finished: false }));
    // All the files to cover of the last record, not all its changed files.
    const some = [SOURCE_FILE, STORY_FILE];
    expectCover("the guarantees of a round that read two files", {}, some, [], left({ not_covered: ["guarantees"] }, { round: 2, files_to_cover: some }));
    // A file to cover is that file, also when its path has the form of a criterion.
    const files = { changed_files: [...LAST_CHANGED, { path: CRITERION_LIKE_FILE, kind: "document", change: "added" }], files_to_cover: [...LAST_COVER, CRITERION_LIKE_FILE] };
    expectCover("a file named like a criterion", { [CRITERION_LIKE_FILE]: ADDED }, [CRITERION_LIKE_FILE], [], left({ not_covered: [CRITERION_LIKE_FILE] }, files));
  });

  it("REQ-068/S-3/AC-1 keeps a reverted file to cover in round 3 while round 2 left it unread, and drops it once it was read", () => {
    const now: Texts = { base: BASE, head: BASE, last_base: BASE, last_head: BASE };
    for (const kind of ["document", "code"]) {
      const reverted = { path: GUIDE_FILE, kind, change: "reverted" };
      const envelope = { round: 2, changed_files: [...LAST_CHANGED.filter((file) => file.path !== GUIDE_FILE), reverted], files_to_cover: [GUIDE_FILE] };
      const moved = { [GUIDE_FILE]: now };
      expectCover(`${kind} unread`, moved, [GUIDE_FILE], [reverted], lastRecord({ envelope, result: { not_covered: [GUIDE_FILE] } }));
      expectCover(`${kind} never displayed`, moved, [GUIDE_FILE], [reverted], lastRecord({ envelope, result: { not_seen: [GUIDE_FILE] } }));
      expectCover(`${kind} read`, moved, [], [], lastRecord({ envelope }));
    }
  });
});

describe("REQ-068/S-3 the kind of a round", () => {
  type Files = Parameters<typeof reviewKind>[0];
  const files = (...given: readonly (readonly [kind: string, change: string])[]): Files => {
    const made: object = given.map(([kind, change], index) => ({ path: `file-${String(index)}`, kind, change }));
    return made as Files;
  };

  it("REQ-068/S-3/AC-5 is documents when every code file was put back, and code while one still differs", () => {
    const cases: readonly (readonly [name: string, files: Files, kind: string, code: boolean])[] = [
      ["no file", files(), "documents", false],
      ["documents and records", files(["document", "modified"], ["record", "modified"]), "documents", false],
      ["a code file put back, alone", files(["code", "reverted"]), "documents", true],
      ["a code file put back, and a document", files(["code", "reverted"], ["document", "added"]), "documents", true],
      ["a code file put back, then one that differs", files(["code", "reverted"], ["code", "modified"]), "code", true],
      ["one that differs, then one put back", files(["code", "modified"], ["code", "reverted"]), "code", true],
      ["a code file added", files(["document", "reverted"], ["code", "added"]), "code", true],
      ["a code file deleted", files(["code", "deleted"]), "code", true],
    ];
    for (const [name, given, kind, code] of cases) expect([reviewKind(given), hasCode(given)], name).toEqual([kind, code]);
  });
});
