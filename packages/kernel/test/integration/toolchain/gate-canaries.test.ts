import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const KERNEL = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

/** The canaries of REQ-038/S-1, in table order: gate, fixture, expected exit and problem code. */
const CANARIES = [
  { gate: "spec check", fixture: "spec-good", exit: 0 },
  { gate: "spec check", fixture: "spec-bad-no-then", exit: 1, problem: "AC_STRUCTURE" },
  { gate: "gate specs", fixture: "spec-good", exit: 0 },
  { gate: "gate specs", fixture: "specs-bad-anchor", exit: 1, problem: "ANCHOR_TARGET_MISSING" },
  { gate: "gate specs", fixture: "specs-bad-item", exit: 1, problem: "CHECKLIST_ITEM_MISSING" },
  { gate: "check coverage", fixture: "spec-good", exit: 0 },
  { gate: "check coverage", fixture: "coverage-bad-untested", exit: 1, problem: "AC_UNTESTED" },
] as const;

function lines(stdout: string): string[] {
  return stdout.replace(/\n+$/, "").split("\n");
}

/** The canary lines of the output: those that start with `ok    ` or `FAIL  `. */
function canaryLines(stdout: string): string[] {
  return lines(stdout).filter((line) => line.startsWith("ok    ") || line.startsWith("FAIL  "));
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-canary-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("REQ-038/S-1 the gate canary harness", () => {
  it("REQ-038/S-1/AC-1 passes every spec-side canary on the real kernel and leaves no temporary folder", async () => {
    await withTempDir(async (tmp) => {
      const result = await run("node", ["scripts/gate-canaries.ts"], repoRoot, { TMPDIR: tmp });

      expect(result.code, result.stderr).toBe(0);
      expect(canaryLines(result.stdout)).toEqual(CANARIES.map((c) => `ok    ${c.gate}: ${c.fixture}`));
      const out = lines(result.stdout);
      expect(out[out.length - 1]).toBe("All gate canaries passed.");
      expect(out[out.length - 2]).toBe("");
      expect(await readdir(tmp)).toEqual([]);
    });
  });

  it("REQ-038/S-1/AC-2 fails the canary of a bad fixture the gate passes, and still runs the others", async () => {
    await withTempDir(async (tmp) => {
      await cp(join(repoRoot, "scripts"), join(tmp, "scripts"), { recursive: true });
      const checklist = join(tmp, "scripts", "canaries", "fixtures", "gates", "specs-bad-anchor", ".factory", "requests", "REQ-001", "checklists", "specs-S-1.yaml");
      const text = await readFile(checklist, "utf8");
      expect(text).toContain("#AC-9");
      await writeFile(checklist, text.split("#AC-9").join("#AC-1"));

      const result = await run("node", [join(tmp, "scripts", "gate-canaries.ts")], tmp, { FX_CANARY_KERNEL: KERNEL });

      expect(canaryLines(result.stdout)).toEqual(
        CANARIES.map((c) =>
          c.fixture === "specs-bad-anchor" ? "FAIL  gate specs: specs-bad-anchor (exit 0, expected 1)" : `ok    ${c.gate}: ${c.fixture}`,
        ),
      );
      const out = lines(result.stdout);
      expect(out[out.length - 1]).toBe("1 gate canary check(s) failed.");
      expect(result.code).toBe(1);
    });
  });

  it("REQ-038/S-1/AC-3 fails every canary when the expected problem code is not in the output", async () => {
    await withTempDir(async (tmp) => {
      const stub = join(tmp, "stub-kernel.mjs");
      await writeFile(
        stub,
        'process.stdout.write(JSON.stringify({ problems: [{ code: "OTHER", message: "x", line: 1 }] }) + "\\n");\nprocess.exitCode = 1;\n',
      );

      const result = await run("node", ["scripts/gate-canaries.ts"], repoRoot, { FX_CANARY_KERNEL: stub });

      expect(canaryLines(result.stdout)).toEqual(
        CANARIES.map((c) =>
          "problem" in c
            ? `FAIL  ${c.gate}: ${c.fixture} (no ${c.problem} in the output)`
            : `FAIL  ${c.gate}: ${c.fixture} (exit 1, expected 0)`,
        ),
      );
      const out = lines(result.stdout);
      expect(out[out.length - 1]).toBe("7 gate canary check(s) failed.");
      expect(result.code).toBe(1);
    });
  });
});
