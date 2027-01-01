import { describe, expect, it } from "vitest";
import { keptReasons, type CheckoutFacts } from "../../../src/story/clean-checkout.ts";

const TODAY = "run-20261229T101112345Z-0000.jsonl";
const OLD = "run-20261128T101112345Z-0000.jsonl";

/** The facts of a checkout that keeps nothing, with a change. */
function facts(change: Partial<CheckoutFacts> = {}): CheckoutFacts {
  return {
    stage: "first",
    modified: [],
    hiddenEdits: [],
    ignored: [],
    nested: [],
    stashes: [],
    linkedWorktrees: [],
    unheld: [],
    remoteUnusable: null,
    leftovers: [],
    alive: [],
    strangeRaw: [],
    raw: [],
    rawTo: false,
    failed: [],
    ...change,
  };
}

/** Each fact that keeps a checkout, with the text that its reason must hold. */
const KEEPING: readonly (readonly [Partial<CheckoutFacts>, string])[] = [
  [{ stashes: ["stash@{0}"] }, "stash@{0}"],
  [{ unheld: ["refs/tags/v1"] }, "refs/tags/v1"],
  [{ unheld: ["refs/fx/discarded/REQ-010-S-1/20260101T000000000Z-0123456789ab", "refs/tags/v1"] }, "delete it with: git update-ref -d <ref>): refs/fx/discarded/REQ-010-S-1/20260101T000000000Z-0123456789ab"],
  [{ modified: ["notes.txt"] }, "notes.txt"],
  [{ remoteUnusable: "origin gives no answer" }, "origin gives no answer"],
  [{ leftovers: [".fx/torn/steps.jsonl"] }, ".fx/torn/steps.jsonl"],
  [{ alive: ["story run REQ-010/S-1 (pid 4242)"] }, "story run REQ-010/S-1 (pid 4242)"],
  [{ raw: [{ name: TODAY, expired: false, copy: "none" }] }, TODAY],
  [{ stage: "before-removal", rawTo: true, raw: [{ name: TODAY, expired: false, copy: "none" }] }, TODAY],
  [{ failed: ["git fsck could not run"] }, "git fsck could not run"],
  [{ hiddenEdits: ["src/hidden.ts"] }, "src/hidden.ts"],
  [{ ignored: [".env"] }, ".env"],
  [{ nested: ["vendor/lib/.git"] }, "vendor/lib/.git"],
  [{ linkedWorktrees: ["/r.worktrees/side"] }, "/r.worktrees/side"],
  [{ strangeRaw: ["diary.txt"] }, "diary.txt"],
];

describe("keptReasons", () => {
  it("REQ-080/S-2/AC-6 gives no reason for a checkout that keeps nothing, nor for a raw output older than 30 days", () => {
    expect(keptReasons(facts())).toEqual([]);
    expect(keptReasons(facts({ raw: [{ name: OLD, expired: true, copy: "none" }] }))).toEqual([]);
  });

  it("REQ-080/S-2/AC-6 gives a reason that names each fact alone, and every reason when they come together", () => {
    for (const [change, named] of KEEPING) expect(keptReasons(facts(change)).join("\n"), JSON.stringify(change)).toContain(named);

    const together = keptReasons(facts(Object.assign({}, ...KEEPING.map(([change]) => change)) as Partial<CheckoutFacts>)).join("\n");
    for (const [, named] of KEEPING) expect(together).toContain(named);
  });

  it("REQ-080/S-2/AC-6 judges a raw output by its destination and by the stage", () => {
    const judged = (stage: CheckoutFacts["stage"], copy: "none" | "same" | "other", expired = false): string =>
      keptReasons(facts({ stage, rawTo: true, raw: [{ name: TODAY, expired, copy }] })).join("\n");
    expect(judged("first", "none"), "it will be copied").toBe("");
    expect(judged("first", "same")).toBe("");
    expect(judged("before-removal", "same")).toBe("");
    expect(judged("before-removal", "none", true), "an expired output is never copied").toBe("");
    expect(judged("first", "other")).toContain(TODAY);
    expect(judged("before-removal", "other")).toContain(TODAY);
  });
});
