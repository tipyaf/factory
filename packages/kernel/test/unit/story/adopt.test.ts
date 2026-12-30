import { describe, expect, it } from "vitest";
import { adoptions, adoptionSpan, committingRecord } from "../../../src/story/adopt.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const OTHER = "REQ-010/S-2";
const STORY_HASH = "sha256:story";
const CHANGED = { changedTests: [{ file: "packages/kernel/test/unit/math.test.ts", title: `${T}/AC-1 doubles` }], supportChanged: ["packages/kernel/test/support/data.ts"] };

interface Commit {
  readonly commit: string;
  readonly message: string;
}

/** A commit of the kernel; `line` is what follows `Fx-Record: `, and without it the message is the subject alone. */
function commit(letter: string, subject: string, line?: string): Commit {
  return { commit: letter.repeat(40), message: line === undefined ? `${subject}\n` : `${subject}\n\nFx-Record: ${line}\n` };
}

const RED = commit("a", `test(${T}): red`, JSON.stringify({ story: STORY_HASH }));
const DISPUTE = commit("b", `test(${T}): dispute 1`, JSON.stringify({ n: 1 }));
const GREEN = commit("c", `feat(${T}): green`);
const REVIEW = commit("d", `test(${T}): review`, JSON.stringify(CHANGED));

function step(name: StepRecord["step"], extra: Partial<StepRecord> = {}): StepRecord {
  return { at: "2026-12-28T00:00:00.000Z", level: "L0", target: T, step: name, ...extra };
}

function recorded(name: StepRecord["step"], from: Commit, extra: Partial<StepRecord> = {}): StepRecord {
  return step(name, { tests: { fingerprint: "f", commit: from.commit }, ...extra });
}

const OPEN_DISPUTE = step("dispute", { n: 1 });
const OPEN_REVIEW = step("review", { findings: [] });

describe("REQ-074/S-1 the records that commits prove", () => {
  it("REQ-074/S-1/AC-6 gives each missing record once, in the order of the commits", () => {
    expect(adoptions({ commits: [RED, DISPUTE, GREEN, REVIEW], steps: [step("started"), OPEN_DISPUTE, OPEN_REVIEW], target: T })).toEqual([
      { step: "red", commit: RED.commit, facts: { story: STORY_HASH } },
      { step: "ruling", commit: DISPUTE.commit, facts: { n: 1 } },
      { step: "green", commit: GREEN.commit, facts: {} },
      { step: "review_red", commit: REVIEW.commit, facts: CHANGED },
    ]);
  });

  it("REQ-074/S-1/AC-6 gives nothing for a commit with its record, of another target, or of a dispute that is not the open one", () => {
    const all = [step("started"), recorded("red", RED), OPEN_DISPUTE, recorded("ruling", DISPUTE, { n: 1, verdict: "accepted" }), step("green"), OPEN_REVIEW, recorded("review_red", REVIEW)];
    expect(adoptions({ commits: [RED, DISPUTE, GREEN, REVIEW], steps: all, target: T })).toEqual([]);

    expect(adoptions({ commits: [RED, DISPUTE, GREEN, REVIEW], steps: [OPEN_DISPUTE, OPEN_REVIEW], target: OTHER })).toEqual([]);

    const second = commit("e", `test(${T}): dispute 2`, JSON.stringify({ n: 2 }));
    expect(adoptions({ commits: [RED, second], steps: [recorded("red", RED), OPEN_DISPUTE], target: T })).toEqual([]);
    expect(adoptions({ commits: [RED, DISPUTE], steps: [recorded("red", RED)], target: T })).toEqual([]);
  });

  it("REQ-074/S-1/AC-6 gives nothing for a red, review or dispute commit without a valid line", () => {
    const steps = [OPEN_DISPUTE, OPEN_REVIEW];
    const subjects = [`test(${T}): red`, `test(${T}): dispute 1`, `test(${T}): review`];
    for (const subject of subjects) {
      for (const line of [undefined, "", "{torn", "null", "[]", '"text"']) {
        expect(adoptions({ commits: [commit("f", subject, line)], steps, target: T }), `${subject} ${String(line)}`).toEqual([]);
      }
    }
    expect(adoptions({ commits: [commit("f", `test(${T}): red`, "{}")], steps, target: T })).toEqual([]);
    expect(adoptions({ commits: [commit("f", `test(${T}): red`, '{"story":1}')], steps, target: T })).toEqual([]);
  });

  it("REQ-074/S-1/AC-7 looks at the commits since the last proven one, up to the next one with a record", () => {
    const span = (commits: readonly Commit[], steps: readonly StepRecord[]): unknown => {
      const input = { commits, steps, target: T };
      return adoptions(input).map((adoption) => adoptionSpan(input, adoption));
    };
    const stray = commit("9", "docs: stray");
    const red = recorded("red", RED);
    expect(span([RED, stray], [])).toEqual([{}]);
    expect(span([RED, stray, GREEN, stray], [red])).toEqual([{ after: RED.commit }]);
    expect(span([RED, DISPUTE, GREEN], [red, OPEN_DISPUTE])).toEqual([
      { after: RED.commit, before: GREEN.commit },
      { after: DISPUTE.commit },
    ]);
    expect(span([RED, GREEN, REVIEW], [red, OPEN_REVIEW, recorded("review_red", REVIEW)])).toEqual([{ after: RED.commit, before: REVIEW.commit }]);

    // A second green commit is not the one the record follows.
    const forged = commit("8", `feat(${T}): green`);
    expect(span([RED, GREEN, forged, REVIEW], [red, step("green"), OPEN_REVIEW])).toEqual([{ after: GREEN.commit }]);

    // A round after a withdrawn one starts from the review fix of the first.
    const fix = commit("7", `feat(${T}): review fix`);
    const second = commit("6", `test(${T}): review`, "{}");
    const withdrawn = [red, step("green"), OPEN_REVIEW, recorded("review_red", REVIEW), step("review_fixed"), step("review_superseded"), step("review", { findings: [] })];
    expect(span([RED, GREEN, REVIEW, fix, second], withdrawn)).toEqual([{ after: fix.commit }]);
  });
});

describe("REQ-078/S-4 the record that the kernel made a commit", () => {
  const MADE = { parent: "1".repeat(40), tree: "2".repeat(40) };
  const RULING = { step: "ruling", commit: DISPUTE.commit, facts: { n: 1 } } as const;
  const committing = (extra: Partial<StepRecord> = {}): StepRecord => step("committing", { of: "ruling", n: 1, ...MADE, ...extra });

  it("REQ-078/S-4/AC-2 answers the latest record of the same step, parent, tree and dispute", () => {
    const record = committing();
    expect(committingRecord([step("started"), record, OPEN_DISPUTE], T, RULING, MADE)).toBe(record);

    const again = committing({ at: "2026-12-29T00:00:00.000Z" });
    const later = committing({ at: "2026-12-30T00:00:00.000Z", tree: "3".repeat(40) });
    expect(committingRecord([record, again, later], T, RULING, MADE)).toBe(again);
  });

  it("REQ-078/S-4/AC-2 answers nothing when one value differs", () => {
    const steps = [step("started"), committing()];
    expect(committingRecord(steps, T, RULING, { ...MADE, parent: "4".repeat(40) }), "parent").toBeUndefined();
    expect(committingRecord(steps, T, RULING, { ...MADE, tree: "4".repeat(40) }), "tree").toBeUndefined();
    expect(committingRecord(steps, T, { step: "red", commit: RED.commit, facts: { story: STORY_HASH } }, MADE), "step").toBeUndefined();
    expect(committingRecord(steps, OTHER, RULING, MADE), "target").toBeUndefined();
    expect(committingRecord(steps, T, { ...RULING, facts: { n: 2 } }, MADE), "dispute").toBeUndefined();
  });
});
