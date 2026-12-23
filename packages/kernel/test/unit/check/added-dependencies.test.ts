import { describe, expect, it } from "vitest";
import { addedDependencies } from "../../../src/check/added-dependencies.ts";

/** A pnpm lockfile text with these keys of `packages`. */
function lockfile(keys: readonly string[]): string {
  return ["lockfileVersion: '9.0'", "", "importers:", "", "  .: {}", "", "packages:", "", ...keys.flatMap((key) => [`  '${key}':`, "    resolution: {integrity: sha512-x}", ""])].join("\n");
}

const BASE = lockfile(["alpha@1.0.0", "removed@1.0.0", "zeta@1.0.0"]);

describe("REQ-057/S-2 the packages a lockfile gains", () => {
  it("REQ-057/S-2/AC-4 lists the new names first, then the new versions, by name", () => {
    const head = lockfile(["@scope/fresh@3.1.0", "alpha@1.0.0", "alpha@2.0.0", "omega@1.0.0", "zeta@1.0.0"]);
    expect(addedDependencies(BASE, head)).toEqual({
      added: [
        { name: "@scope/fresh", version: "3.1.0", isNew: true },
        { name: "omega", version: "1.0.0", isNew: true },
        { name: "alpha", version: "2.0.0", isNew: false },
      ],
    });
    expect(addedDependencies(undefined, lockfile(["alpha@1.0.0"]))).toEqual({ added: [{ name: "alpha", version: "1.0.0", isNew: true }] });
  });

  it("REQ-057/S-2/AC-4 an undefined head adds nothing and a text that is not a lockfile gives PR_LOCKFILE", () => {
    expect(addedDependencies(BASE, undefined)).toEqual({ added: [] });
    const pairs: readonly (readonly [base: string, head: string])[] = [
      [BASE, "not a lockfile\n"],
      [BASE, "packages: [\n"],
      ["not a lockfile\n", BASE],
    ];
    for (const [base, head] of pairs) {
      const result = addedDependencies(base, head);
      expect(result).not.toHaveProperty("added");
      expect("problem" in result ? result.problem.code : undefined, head).toBe("PR_LOCKFILE");
    }
  });
});
