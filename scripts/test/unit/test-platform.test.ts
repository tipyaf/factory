import { describe, expect, it } from "vitest";
import { parseMacosList, platformProblems } from "../../test-platform.ts";

const files = ["a/test/integration/one.test.ts", "a/test/integration/two.test.ts", "a/test/integration/three.test.ts"];
const plain = (): string => "nothing special";

describe("parseMacosList", () => {
  it("keeps the paths and drops comments and blank lines", () => {
    expect(parseMacosList("# why\n\na/one.test.ts\n  b/two.test.ts  \n# end\n")).toEqual(["a/one.test.ts", "b/two.test.ts"]);
  });
});

describe("platformProblems", () => {
  it("accepts a sorted list of known files", () => {
    expect(platformProblems(files, [files[1] ?? "", files[2] ?? ""].sort(), plain)).toEqual([]);
  });

  it("rejects an entry that is not an integration test file", () => {
    expect(platformProblems(files, ["a/test/integration/gone.test.ts"], plain)).toEqual([
      "scripts/macos-integration-tests.txt: not an integration test file: a/test/integration/gone.test.ts",
    ]);
  });

  it("rejects a duplicate and an unsorted list", () => {
    const [one = "", two = ""] = files;
    const problems = platformProblems(files, [two, one, one], plain);
    expect(problems).toContain(`scripts/macos-integration-tests.txt: listed twice: ${one}`);
    expect(problems).toContain("scripts/macos-integration-tests.txt: entries must be sorted");
  });

  it("rejects a test that needs macOS and is not in the list", () => {
    const read = (file: string): string => (file.endsWith("two.test.ts") ? "spawn('sandbox-exec')" : "ok");
    expect(platformProblems(files, [], read)).toEqual([
      "needs macOS (sandbox-exec) but is not in scripts/macos-integration-tests.txt: a/test/integration/two.test.ts",
    ]);
    expect(platformProblems(files, ["a/test/integration/two.test.ts"], read)).toEqual([]);
  });
});
