import { describe, expect, it } from "vitest";
import { parseStoryFile } from "../../../src/rules/boundary.ts";
import { groupOf } from "../../../src/rules/groups.ts";
import { runRecord } from "../../support/read-records.ts";

const PROJECT = "alpha";

function story(id: string, files: number | null, criteria: number | null, component = "kernel") {
  return { id, component, files, criteria };
}

/** The facts of `REQ-010`; `stacks` gives the stack of each component of the project file. */
const FACTS = {
  project: PROJECT,
  request: "REQ-010",
  type: "feature",
  components: ["kernel"],
  stacks: { kernel: "node-ts" },
  stories: [story("S-1", 2, 3), story("S-2", 4, 5), story("S-3", 5, 2)],
};

/** The group of a run on this target, with the facts of `REQ-010` changed. */
function groupFor(target: string, change: object = {}, project = PROJECT) {
  return groupOf({ project, run: runRecord(target, 1), requests: [{ ...FACTS, ...change }] });
}

describe("REQ-072/S-3 groupOf", () => {
  it("REQ-072/S-3/AC-1 a story and a request get their size and stack, and a target with no facts is not comparable", () => {
    const known = { project: PROJECT, type: "feature", step: "green", agent: "developer", stack: "node-ts", comparable: true };
    expect(groupFor("REQ-010/S-1")).toMatchObject({ ...known, size: "S" });
    expect(groupFor("REQ-010/S-2")).toMatchObject({ ...known, size: "M" });
    expect(groupFor("REQ-010/S-3")).toMatchObject({ ...known, size: "L" });
    expect(groupFor("REQ-010")).toMatchObject({ ...known, size: "L" });
    expect(groupFor("REQ-010/S-4")).toMatchObject({ project: PROJECT, step: "green", agent: "developer", stack: "unknown", size: "unknown", comparable: false });
    const other = { project: PROJECT, step: "green", agent: "developer", type: "unknown", stack: "unknown", size: "unknown", comparable: false };
    expect(groupFor("factory")).toMatchObject(other);
  });

  it("REQ-072/S-3/AC-1 one missing fact, or the facts of another project, make a run not comparable", () => {
    expect(groupFor("REQ-010/S-1", { type: null })).toMatchObject({ type: "unknown", stack: "node-ts", size: "S", comparable: false });
    expect(groupFor("REQ-010/S-1", { stacks: {} })).toMatchObject({ type: "feature", stack: "unknown", size: "S", comparable: false });
    const incomplete = [story("S-1", null, 3), story("S-2", 1, null), story("S-3", 1, 1)];
    for (const target of ["REQ-010/S-1", "REQ-010/S-2", "REQ-010"]) {
      expect(groupFor(target, { stories: incomplete }), target).toMatchObject({ type: "feature", stack: "node-ts", size: "unknown", comparable: false });
    }
    const twoComponents = { components: ["kernel", "web"] };
    expect(groupFor("REQ-010", twoComponents)).toMatchObject({ stack: "unknown", comparable: false });
    expect(groupFor("REQ-010/S-1", {}, "beta")).toMatchObject({ project: "beta", type: "unknown", stack: "unknown", size: "unknown", comparable: false });
  });

  it("REQ-072/S-3/AC-1 each bound of a size holds alone, and a request adds its stories and joins its distinct stacks in order", () => {
    const sizes = [[2, 4, "M"], [3, 3, "M"], [4, 6, "L"], [5, 5, "L"]] as const;
    for (const [files, criteria, size] of sizes) {
      expect(groupFor("REQ-010/S-1", { stories: [story("S-1", files, criteria)] }).size, `${String(files)} files, ${String(criteria)} criteria`).toBe(size);
    }
    const mixed = {
      components: ["web", "kernel", "core"],
      stacks: { web: "react", kernel: "node-ts", core: "node-ts", unused: "python" },
      stories: [story("S-1", 1, 1, "web"), story("S-2", 1, 2, "core")],
    };
    expect(groupFor("REQ-010", mixed)).toMatchObject({ stack: "node-ts+react", size: "S", comparable: true });
    expect(groupFor("REQ-010/S-1", mixed)).toMatchObject({ stack: "react", size: "S", comparable: true });

    // The headings of an example in a fenced code block are no criteria: the story keeps its one criterion.
    const example = ["```markdown", "### AC-1 — an example", "### AC-2 — an example", "### AC-3 — an example", "```"];
    const text = ["---", "component: kernel", "predicted_files: [a.ts]", "---", "## Acceptance criteria", "### AC-1 — the only one", "Given a text", "## Notes", ...example, ""].join("\n");
    expect(parseStoryFile(text)).toEqual({ component: "kernel", files: 1, criteria: 1 });
  });
});
