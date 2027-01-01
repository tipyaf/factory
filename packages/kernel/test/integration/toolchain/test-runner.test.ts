// needs-macos (not on CI): listed since the first split (7e45c508c) without a recorded reason; it passes in the factory box
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { run, withTempWorkspace } from "../../support/temp-workspace.ts";

// The copies leave out the real tests of every package, so `pnpm test` inside a copy runs the files written here and the
// tests of scripts/. The host tests of core open a socket, which the sandbox of a request check refuses. The watcher's tests
// read the process table with `ps`, which it refuses too: `pnpm test:macos` runs them outside a sandbox.
const OMIT = { omit: ["packages/kernel/test", "packages/core/test", "packages/spike/test", "scripts/test/integration/watch-run.test.ts"] } as const;

async function write(dir: string, path: string, content: string): Promise<void> {
  const full = join(dir, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content);
}

const passingTest = (title: string): string =>
  `import { expect, it } from "vitest";\n\nit("${title}", () => {\n  expect(1 + 1).toBe(2);\n});\n`;

describe("REQ-001/S-2 test runner with tests under test/ only", () => {
  it("REQ-001/S-2/AC-1 runs unit and integration tests", async () => {
    await withTempWorkspace(async (dir) => {
      await write(dir, "packages/kernel/test/unit/sample.test.ts", passingTest("unit sample"));
      await write(dir, "packages/kernel/test/integration/sample.test.ts", passingTest("integration sample"));
      const result = await run("pnpm", ["test"], dir);
      const output = result.stdout + result.stderr;
      expect(output).toContain("unit sample");
      expect(output).toContain("integration sample");
      expect(result.code, output).toBe(0);
    }, OMIT);
  });

  it("REQ-001/S-2/AC-2 a test file under src fails the run", async () => {
    await withTempWorkspace(async (dir) => {
      await write(dir, "packages/kernel/test/unit/sample.test.ts", passingTest("unit sample"));
      await write(dir, "packages/kernel/src/x.test.ts", passingTest("misplaced"));
      const result = await run("pnpm", ["test"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("tests must live under test/: packages/kernel/src/x.test.ts");
    }, OMIT);
  });

  it("REQ-001/S-2/AC-3 a focused test fails the run", async () => {
    await withTempWorkspace(async (dir) => {
      const focused = passingTest("focused").replace('it("', ["it", "only"].join(".") + '("');
      await write(dir, "packages/kernel/test/unit/focused.test.ts", focused);
      const result = await run("pnpm", ["test"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("packages/kernel/test/unit/focused.test.ts");
    }, OMIT);
  });

  it("REQ-001/S-2/AC-3 a skipped test fails the run", async () => {
    await withTempWorkspace(async (dir) => {
      const skipped = passingTest("skipped").replace('it("', ["it", "skip"].join(".") + '("');
      await write(dir, "packages/kernel/test/unit/sample.test.ts", passingTest("unit sample"));
      await write(dir, "packages/kernel/test/unit/skipped.test.ts", skipped);
      const result = await run("pnpm", ["test"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("packages/kernel/test/unit/skipped.test.ts");
    }, OMIT);
  });

  it("REQ-001/S-2/AC-4 a temporary workspace is removed after a passing test", async () => {
    let seen = "";
    await withTempWorkspace(async (dir) => {
      seen = dir;
      await Promise.resolve();
    }, OMIT);
    await expect(stat(seen)).rejects.toThrow();
  });

  it("REQ-001/S-2/AC-4 a temporary workspace is removed after a failing test", async () => {
    let seen = "";
    await expect(
      withTempWorkspace(async (dir) => {
        seen = dir;
        await Promise.resolve();
        throw new Error("failing on purpose");
      }, OMIT),
    ).rejects.toThrow("failing on purpose");
    expect(seen).not.toBe("");
    await expect(stat(seen)).rejects.toThrow();
  });
});

describe("REQ-001 check-tests refuses a time limit (ADR-0076)", () => {
  it("names the file and the line of a limit written on a test", async () => {
    await withTempWorkspace(async (dir) => {
      const limited = passingTest("limited").replace("});\n", "}, 5000);\n");
      await write(dir, "packages/kernel/test/unit/limited.test.ts", limited);
      const result = await run("node", ["scripts/check-tests.ts"], dir);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("time limit on a test or a hook: packages/kernel/test/unit/limited.test.ts:5:");
    }, OMIT);
  });

  it("refuses a test that skips itself, but for the lines it keeps on purpose", async () => {
    await withTempWorkspace(async (dir) => {
      // Assembled so that this file holds no line the script refuses.
      const kept = `if (name === undefined) return ${["context", "skip"].join(".")}();`;
      await write(dir, "packages/kernel/test/integration/cli/clean.test.ts", `${kept}\n`);
      expect((await run("node", ["scripts/check-tests.ts"], dir)).code).toBe(0);
      await write(dir, "packages/kernel/test/integration/cli/clean.test.ts", `${kept}\n${kept}\n`);
      await write(dir, "packages/kernel/test/unit/other.test.ts", `${kept}\n`);
      const result = await run("node", ["scripts/check-tests.ts"], dir);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("focused or skipped test: packages/kernel/test/integration/cli/clean.test.ts:2");
      expect(result.stderr).not.toContain("clean.test.ts:1");
      expect(result.stderr).toContain("focused or skipped test: packages/kernel/test/unit/other.test.ts:1");
    }, OMIT);
  });
});

describe("REQ-020/S-1 check-tests ignores string literals", () => {
  const fixtureTest =
    'import { expect, it } from "vitest";\n\nconst text = "describe.skip(";\n\nit("fixture text", () => {\n  expect(text.length).toBe(14);\n});\n';

  it("REQ-020/S-1/AC-4 pnpm test accepts fixture text in a string literal", async () => {
    await withTempWorkspace(async (dir) => {
      await write(dir, "packages/kernel/test/unit/fixture.test.ts", fixtureTest);
      const result = await run("pnpm", ["test"], dir);
      expect(result.stdout + result.stderr).toContain("fixture text");
      expect(result.code, result.stdout + result.stderr).toBe(0);
    }, OMIT);
  });

  it("REQ-020/S-1/AC-4 pnpm test still refuses a skipped test", async () => {
    await withTempWorkspace(async (dir) => {
      await write(dir, "packages/kernel/test/unit/fixture.test.ts", fixtureTest);
      await write(dir, "packages/kernel/test/unit/skipped.test.ts", 'import { it } from "vitest";\n\nit.skip("later", () => {});\n');
      const result = await run("pnpm", ["test"], dir);
      const output = result.stdout + result.stderr;
      expect(result.code).toBe(1);
      expect(output).toContain("focused or skipped test: packages/kernel/test/unit/skipped.test.ts:3");
      expect(output).not.toContain("packages/kernel/test/unit/fixture.test.ts");
    }, OMIT);
  });
});

describe("REQ-020/S-1 check-tests reads the test files with a parser", () => {
  it("refuses a file that does not parse, names it and still checks the other files", async () => {
    await withTempWorkspace(async (dir) => {
      const open = "const s = 'open\n";
      await write(dir, "packages/kernel/test/unit/fixtures/open.ts", open);
      await write(dir, "packages/kernel/test/unit/open.md", open);
      const accepted = await run("node", ["scripts/check-tests.ts"], dir);
      expect(accepted.code, accepted.stderr).toBe(0);
      await write(dir, "packages/kernel/test/unit/open.test.ts", `const a = 1;\n\n${open}`);
      // The parser takes each of these for the end of a line; the other lines that check-tests says do not.
      await write(dir, "packages/kernel/test/unit/breaks.test.ts", `const a = "\u2028\u2029"; /* \r */\r\n${open}`);
      await write(dir, "packages/kernel/test/unit/skipped.test.ts", 'it.skip("later", () => {});\n');
      const result = await run("node", ["scripts/check-tests.ts"], dir);
      expect(result.code).toBe(1);
      expect(result.stderr.trimEnd().split("\n").map((line) => line.replace(/((?:open|breaks)\.test\.ts:\d+: ).+/, "$1…")).sort()).toEqual([
        "cannot be parsed, so its tests cannot be checked: packages/kernel/test/unit/breaks.test.ts:2: …",
        "cannot be parsed, so its tests cannot be checked: packages/kernel/test/unit/open.test.ts:3: …",
        "focused or skipped test: packages/kernel/test/unit/skipped.test.ts:1",
      ]);
    }, OMIT);
  });

  it("reads the letter case of an extension as it reads the small letters", async () => {
    await withTempWorkspace(async (dir) => {
      await write(dir, "packages/kernel/test/unit/divided.test.TS", 'half = 1. / 2; it.only("a", run); // end\n');
      await write(dir, "packages/kernel/src/x.test.TS", passingTest("misplaced"));
      const result = await run("node", ["scripts/check-tests.ts"], dir);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("focused or skipped test: packages/kernel/test/unit/divided.test.TS:1\n");
      expect(result.stderr).toContain("tests must live under test/: packages/kernel/src/x.test.TS\n");
    }, OMIT);
  });

  it("reports what follows a division on its line, for each of the three rules", async () => {
    await withTempWorkspace(async (dir) => {
      const lines = ['it.only("a", run);', 'it("b", (context) => context.skip());', 'it("c", run, 500);'];
      await write(dir, "packages/kernel/test/unit/divided.test.ts", lines.map((line) => `half = 1. / 2; ${line} // end\n`).join(""));
      const result = await run("node", ["scripts/check-tests.ts"], dir);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("focused or skipped test: packages/kernel/test/unit/divided.test.ts:1\n");
      expect(result.stderr).toContain("focused or skipped test: packages/kernel/test/unit/divided.test.ts:2\n");
      expect(result.stderr).toContain("time limit on a test or a hook: packages/kernel/test/unit/divided.test.ts:3:");
    }, OMIT);
  });
});
