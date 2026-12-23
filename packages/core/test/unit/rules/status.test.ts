import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { copyStatus } from "../../../src/rules/status.ts";

interface File {
  readonly origin: "checkout" | "main";
  readonly kind: "steps" | "runs";
  readonly size: number;
  readonly sha256: string;
}

interface Checkout {
  readonly path: string;
  readonly project: string;
  readonly mainCommit: string;
  readonly files: readonly File[];
}

interface Copy {
  readonly epoch: string;
  readonly lastImport: { readonly at: string; readonly result: "done" | "failed"; readonly code: string | null; readonly message: string | null } | null;
  readonly checkouts: readonly Checkout[];
}

const AT = "2026-12-23T10:00:00.000Z";
const STEPS: File = { origin: "checkout", kind: "steps", size: 10, sha256: "a1".repeat(32) };
const MAIN_STEPS: File = { ...STEPS, origin: "main" };
const RUNS: File = { origin: "checkout", kind: "runs", size: 20, sha256: "b2".repeat(32) };
const ONE: Checkout = { path: "/work/one", project: "alpha", mainCommit: "1".repeat(40), files: [STEPS, MAIN_STEPS] };
const TWO: Checkout = { path: "/work/two", project: "beta", mainCommit: "2".repeat(40), files: [STEPS] };

const DONE: Copy = { epoch: "e5".repeat(16), lastImport: { at: AT, result: "done", code: null, message: null }, checkouts: [ONE, TWO] };
const FAILED: Copy = { ...DONE, lastImport: { at: AT, result: "failed", code: "RECORD_MALFORMED", message: "not JSON" } };

/** The state and the codes of a copy against sources whose first checkout is changed. */
function against(change: Partial<Checkout>, copy = DONE): unknown {
  return statusOf(copy, [{ ...ONE, ...change }, TWO]);
}

function statusOf(copy: Copy, checkouts: readonly Checkout[]): { state: string; codes: string[] } {
  const { state, reasons } = copyStatus({ copy, now: { checkouts } });
  return { state, codes: reasons.map((reason: Problem) => reason.code) };
}

describe("REQ-059/S-4 copyStatus", () => {
  it("REQ-059/S-4/AC-2 a copy equal to the sources is current, with no reason", () => {
    // Other objects with the same values.
    expect(copyStatus({ copy: DONE, now: { checkouts: structuredClone([ONE, TWO]) } })).toEqual({ state: "current", reasons: [] });
  });

  it("REQ-059/S-4/AC-2 a failed last import or unreadable sources are failed, also when a file changed", () => {
    expect(statusOf(FAILED, [ONE, TWO])).toEqual({ state: "failed", codes: ["COPY_IMPORT_FAILED"] });

    const problems = [
      { code: "SOURCE_MISSING", message: "no such checkout", line: 1, path: "/work/one" },
      { code: "RECORD_MALFORMED", message: "not JSON", line: 3, path: "/work/two/.factory/state/steps.jsonl" },
    ];
    expect(copyStatus({ copy: DONE, now: { problems } })).toEqual({ state: "failed", reasons: problems });

    const both = statusOf(FAILED, [{ ...ONE, files: [RUNS] }, TWO]);
    expect(both.state).toBe("failed");
    expect(both.codes).toContain("COPY_IMPORT_FAILED");
  });

  it("REQ-059/S-4/AC-2 each difference between the copy and the sources is stale with its own code", () => {
    const never = statusOf({ ...DONE, lastImport: null, checkouts: [] }, [ONE, TWO]);
    expect(never.state).toBe("stale");
    expect(never.codes).toContain("COPY_NEVER_IMPORTED");

    const three: Checkout = { ...TWO, path: "/work/three" };
    for (const checkouts of [[ONE, TWO, three], [ONE]]) {
      const listed = statusOf(DONE, checkouts);
      expect(listed.state, String(checkouts.length)).toBe("stale");
      expect(listed.codes, String(checkouts.length)).toContain("COPY_LIST_CHANGED");
    }

    expect(against({ project: "gamma" })).toEqual({ state: "stale", codes: ["COPY_PROJECT_CHANGED"] });
    expect(against({ mainCommit: "3".repeat(40) })).toEqual({ state: "stale", codes: ["COPY_MAIN_MOVED"] });

    const changed = { state: "stale", codes: ["COPY_FILE_CHANGED"] };
    expect(against({ files: [{ ...STEPS, sha256: "c3".repeat(32) }, MAIN_STEPS] }), "another fingerprint").toEqual(changed);
    expect(against({ files: [{ ...STEPS, size: 11 }, MAIN_STEPS] }), "another size").toEqual(changed);
    expect(against({ files: [MAIN_STEPS] }), "only in the copy").toEqual(changed);
    expect(against({ files: [STEPS, MAIN_STEPS, RUNS] }), "only in the sources").toEqual(changed);
    expect(against({ files: [MAIN_STEPS, RUNS] }), "one gone and one added").toEqual({ state: "stale", codes: ["COPY_FILE_CHANGED", "COPY_FILE_CHANGED"] });
  });
});
