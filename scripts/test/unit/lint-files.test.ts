import { describe, expect, it } from "vitest";
import { lintTargets } from "../../lint-files.ts";

describe("REQ-067 the files that the lint of a story looks at", () => {
  it("keeps the program files of the change", () => {
    expect(lintTargets(["packages/kernel/src/a.ts", "docs/a.md", "scripts/b.mjs", "box/checks.yaml"])).toEqual(["packages/kernel/src/a.ts", "scripts/b.mjs"]);
    expect(lintTargets(["docs/a.md"])).toEqual([]);
  });

  it.each(["eslint.config.js", "eslint-suppressions.json", "packages/core/lint.config.js", "packages/kernel/package.json", "package.json", "pnpm-lock.yaml", "tsconfig.base.json", "packages/core/tsconfig.json"])(
    "looks at everything when %s changes",
    (path) => {
      expect(lintTargets(["packages/kernel/src/a.ts", path])).toBe("all");
    },
  );
});
