import { describe, expect, it } from "vitest";
import { outOfScope } from "../../../src/story/scope.ts";

describe("REQ-015/S-4 changes outside the writable paths", () => {
  it("REQ-015/S-4/AC-1 returns the changed paths that match no writable path, dot folders under a glob included", () => {
    const before = { "src/a.ts": "1", "notes.md": "2" };
    const after = { "src/a.ts": "3", "notes.md": "2", "docs/new.md": "4", "pkg/package.json": "5", "src/.config/a.json": "7" };
    expect(outOfScope({ before, after, writable: ["src/**", "docs/new.md"] })).toEqual(["pkg/package.json"]);
  });

  it("REQ-015/S-4/AC-1 a path removed during the run is returned too, sorted with the others", () => {
    const before = { "src/a.ts": "1", "notes.md": "2", "old.ts": "6" };
    const after = { "src/a.ts": "3", "notes.md": "2", "docs/new.md": "4", "pkg/package.json": "5" };
    expect(outOfScope({ before, after, writable: ["src/**", "docs/new.md"] })).toEqual(["old.ts", "pkg/package.json"]);
  });

  it("REQ-015/S-4/AC-1 an unchanged fingerprint outside the writable paths is not returned", () => {
    const files = { "notes.md": "2", "pkg/package.json": "5" };
    expect(outOfScope({ before: files, after: { ...files }, writable: ["src/**"] })).toEqual([]);
  });
});
