import { describe, expect, it } from "vitest";
import { platformProblems } from "../../../../../scripts/test-platform.ts";

const LIST = "scripts/macos-integration-tests.txt";

const texts: Readonly<Record<string, string>> = {
  "a.test.ts": "it('runs', async () => {\n  await withStoryRepo(async (repo) => {});\n});\n",
  "b.test.ts": 'it(\'gates\', async () => {\n  await fx(["gate", "specs", "REQ-010/S-1"], root);\n});\n',
  "c.test.ts": "await withStoryRepo(async (repo) => {});\nexpectPlatformRefusal(result);\n",
  "d.test.ts": 'await fx(["gate", "status", "REQ-010"], root);\n',
  "e.test.ts": 'describe.skipIf(process.platform !== "darwin")("on macOS", () => {\n  it("runs", async () => {\n    await withStoryRepo(async (repo) => {});\n  });\n});\n',
  "f.test.ts": "const os = process.platform;\nawait withStoryRepo(async (repo) => {});\n",
};
const files = Object.keys(texts);
const read = (file: string): string => texts[file] ?? "";

describe("platformProblems markers", () => {
  it("REQ-043/S-3/AC-1 reports a withStoryRepo or specs-gate file left out of the list, and none once listed", () => {
    expect([...platformProblems(files, [], read)].sort()).toEqual(
      [
        `needs macOS (withStoryRepo\\() but is not in ${LIST}: a.test.ts`,
        `needs macOS ("gate", "specs") but is not in ${LIST}: b.test.ts`,
        `needs macOS (withStoryRepo\\() but is not in ${LIST}: f.test.ts`,
      ].sort(),
    );
    expect(platformProblems(files, ["a.test.ts", "b.test.ts", "f.test.ts"], read)).toEqual([]);
  });

  it("REQ-043/S-3/AC-1 exempts a file that branches on the platform whatever its marker", () => {
    const own: Readonly<Record<string, string>> = {
      "g.test.ts": 'it.runIf(process.platform === "darwin")("runs", () => {\n  spawn("sandbox-exec");\n});\n',
      "h.test.ts": 'const dir = "/private/tmp/x";\nexpectPlatformRefusal(result);\n',
    };
    expect(platformProblems(Object.keys(own), [], (file) => own[file] ?? "")).toEqual([]);
  });
});
