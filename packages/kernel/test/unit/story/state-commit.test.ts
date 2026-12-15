import { describe, expect, it } from "vitest";
import { stateCommitPlan, stateOnlyCommit } from "../../../src/story/state-commit.ts";

const STEPS = ".factory/state/steps.jsonl";
const CORRECTIONS = ".factory/state/corrections.jsonl";
const GATES = ".factory/state/gates.jsonl";

const A = '{"a":1}\n';
const B = '{"b":2}\n';

type Change = Parameters<typeof stateOnlyCommit>[0][number];

const APPEND: Change = { path: STEPS, status: "M", mode: "100644", before: A, after: A + B };
const ADDED: Change = { path: ".factory/state/runs.jsonl", status: "A", mode: "100644", before: undefined, after: '{"r":1}\n' };

/** The change a commit of the plan's write makes to a file whose tip text is `tip`. */
function changeOf(path: string, tip: string | undefined, after: string): Change {
  return tip === undefined ? { path, status: "A", mode: "100644", before: undefined, after } : { path, status: "M", mode: "100644", before: tip, after };
}

describe("REQ-034/S-1 the state commit plan", () => {
  it("REQ-034/S-1/AC-1 appends the lines the tip lacks, after the tip's text, and writes nothing new otherwise", () => {
    const a = stateCommitPlan({ [STEPS]: { work: A + B, tip: A }, [CORRECTIONS]: { work: '{"x":1}\n', tip: undefined } });
    expect(a.problems).toEqual([]);
    expect(a.writes).toEqual({ [STEPS]: A + B, [CORRECTIONS]: '{"x":1}\n' });

    const b = stateCommitPlan({ [STEPS]: { work: A, tip: A } });
    expect(b.problems).toEqual([]);
    expect(b.writes).toEqual({});

    const c = stateCommitPlan({ [STEPS]: { work: A + '{"c":3}\n', tip: A + B } });
    expect(c.problems).toEqual([]);
    expect(c.writes).toEqual({ [STEPS]: A + B + '{"c":3}\n' });

    const d = stateCommitPlan({ [STEPS]: { work: B, tip: A + B } });
    expect(d.problems).toEqual([]);
    expect(d.writes).toEqual({});

    // Every write of the plan is a commit the PR walk accepts.
    const tips: Readonly<Record<string, string | undefined>> = { [STEPS]: A, [CORRECTIONS]: undefined };
    expect(stateOnlyCommit(Object.entries(a.writes).map(([path, text]) => changeOf(path, tips[path], text)))).toBe(true);
    expect(stateOnlyCommit(Object.entries(c.writes).map(([path, text]) => changeOf(path, A + B, text)))).toBe(true);

    // A state file whose name the PR walk refuses (a space) is never part of a write the walk would refuse.
    const odd = stateCommitPlan({ [STEPS]: { work: A + B, tip: A }, [".factory/state/run log.jsonl"]: { work: '{"r":1}\n', tip: undefined } });
    const oddTips: Readonly<Record<string, string | undefined>> = { [STEPS]: A };
    const oddChanges = Object.entries(odd.writes).map(([path, text]) => changeOf(path, oddTips[path], text));
    expect(oddChanges.length === 0 || stateOnlyCommit(oddChanges)).toBe(true);
  });

  it("REQ-034/S-1/AC-1 refuses a line that is not a JSON object, or a tip without its final line feed, and writes nothing", () => {
    const e = stateCommitPlan({ [STEPS]: { work: A, tip: A + "{bad\n" }, [GATES]: { work: '{"g":1}\n', tip: '{"g":1}\n' } });
    expect(e.writes).toEqual({});
    expect(e.problems).toHaveLength(1);
    expect(e.problems[0]?.code).toBe("STATE_COMMIT_DIVERGED");
    expect(e.problems[0]?.message).toContain(STEPS);
    expect(e.problems[0]?.message).not.toContain(GATES);

    const f = stateCommitPlan({ [STEPS]: { work: A + '{"r":1}\n', tip: '{"a":1}' } });
    expect(f.writes).toEqual({});
    expect(f.problems).toHaveLength(1);
    expect(f.problems[0]?.code).toBe("STATE_COMMIT_DIVERGED");
    expect(f.problems[0]?.message).toContain(STEPS);
    expect(f.problems[0]?.message).toMatch(/final line feed/);
  });

  it("REQ-034/S-1/AC-1 a commit is state-only when every change appends to a state file", () => {
    expect(stateOnlyCommit([APPEND, ADDED])).toBe(true);

    const refused: Record<string, Change[]> = {
      empty: [],
      "a source file": [APPEND, { path: "packages/kernel/src/a.ts", status: "M", mode: "100644", before: "a\n", after: "a\nb\n" }],
      "a sub-folder": [{ ...APPEND, path: ".factory/state/sub/x.jsonl" }],
      "not jsonl": [{ ...APPEND, path: ".factory/state/notes.md" }],
      "a build checklist": [{ ...APPEND, path: ".factory/requests/REQ-010/checklists/build-S-1.yaml" }],
      "a line feed in the name": [{ ...APPEND, path: ".factory/state/a\nb.jsonl" }],
      deletion: [{ path: STEPS, status: "D", mode: "100644", before: A, after: undefined }],
      rename: [{ ...APPEND, status: "R" }],
      "type change to a symlink": [{ path: GATES, status: "T", mode: "120000", before: A, after: "steps.jsonl" }],
      "added symlink": [{ ...ADDED, mode: "120000" }],
      "mode change": [{ ...APPEND, mode: "100755" }],
      "rewritten line": [{ ...APPEND, before: '{"g":"fail"}\n', after: '{"g":"pass"}\n' }],
      "dropped line": [{ ...APPEND, before: A + B, after: A }],
      reorder: [{ ...APPEND, before: A + B, after: B + A }],
      "broken last line": [{ ...APPEND, before: '{"a":1}', after: A + B }],
    };
    for (const [name, changes] of Object.entries(refused)) expect(stateOnlyCommit(changes), name).toBe(false);
  });
});
