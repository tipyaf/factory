import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { acceptanceChecklist } from "../../../src/story/request.ts";

const ANCHOR = ".factory/requests/REQ-010/request.md#stories";

interface Parsed {
  readonly format: number;
  readonly stage: string;
  readonly target: string;
  readonly items: readonly { readonly id: string; readonly state: string; readonly anchor?: string; readonly reason?: string }[];
}

function built(checks: readonly { name: string; ok: boolean }[], complete: boolean): Parsed {
  return parse(acceptanceChecklist({ request: "REQ-010", checks, complete })) as Parsed;
}

function item(parsed: Parsed, id: string): Parsed["items"][number] | undefined {
  return parsed.items.find((entry) => entry.id === id);
}

const NAMES = ["install", "unit tests", "integration tests", "test check no-skip", "rule CODE-002", "request check mutation-dry-run", "coverage"];

describe("REQ-027/S-3 the acceptance checklist", () => {
  it("REQ-027/S-3/AC-1 groups the checks into the four items and names each failed check", () => {
    const failed = new Set(["integration tests", "rule CODE-002"]);
    const parsed = built(
      NAMES.map((name) => ({ name, ok: !failed.has(name) })),
      true,
    );
    expect(parsed.format).toBe(1);
    expect(parsed.stage).toBe("acceptance");
    expect(parsed.target).toBe("REQ-010");
    expect(parsed.items.map((entry) => entry.id)).toEqual(["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"]);
    expect(item(parsed, "stories-landed")).toEqual({ id: "stories-landed", state: "covered", anchor: ANCHOR });
    expect(item(parsed, "coverage-complete")).toEqual({ id: "coverage-complete", state: "covered", anchor: ANCHOR });
    expect(item(parsed, "tests-green")).toEqual({ id: "tests-green", state: "missing", reason: "integration tests fails" });
    expect(item(parsed, "profile-checks-pass")).toEqual({ id: "profile-checks-pass", state: "missing", reason: "rule CODE-002 fails" });
  });

  it("REQ-027/S-3/AC-1 covers the four items when every check passes", () => {
    const parsed = built(
      NAMES.map((name) => ({ name, ok: true })),
      true,
    );
    expect(parsed.items).toEqual(
      ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"].map((id) => ({ id, state: "covered", anchor: ANCHOR })),
    );
  });

  it("REQ-027/S-3/AC-1 joins the reasons of several failed checks of one group with a semicolon", () => {
    const parsed = built(
      NAMES.map((name) => ({ name, ok: name !== "unit tests" && name !== "integration tests" })),
      true,
    );
    expect(item(parsed, "tests-green")?.reason).toBe("unit tests fails; integration tests fails");
  });

  it("REQ-027/S-3/AC-2 a failed install leaves the items with no check not run", () => {
    const parsed = built([{ name: "install", ok: false }], false);
    expect(parsed.items).toEqual([
      { id: "stories-landed", state: "covered", anchor: ANCHOR },
      { id: "tests-green", state: "missing", reason: "install fails" },
      { id: "profile-checks-pass", state: "missing", reason: "not run: install fails" },
      { id: "coverage-complete", state: "missing", reason: "not run: install fails" },
    ]);
  });

  it("REQ-027/S-3/AC-2 a complete run with no profile check covers the item that has none", () => {
    const parsed = built(
      [
        { name: "install", ok: true },
        { name: "unit tests", ok: true },
        { name: "coverage", ok: true },
      ],
      true,
    );
    expect(item(parsed, "profile-checks-pass")).toEqual({ id: "profile-checks-pass", state: "covered", anchor: ANCHOR });
  });
});
