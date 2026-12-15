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

/**
 * Asserts that `want` appears in `got` in order, other lines (the canaries that later stories of the request add) allowed in
 * between: REQ-038/S-1 specifies its own canary lines, not the whole output of the harness, which REQ-038/S-2 extends.
 */
function expectInOrder(got: string[], want: string[]): void {
  let from = 0;
  for (const line of want) {
    const at = got.indexOf(line, from);
    expect(at, `missing or out of order: ${line}`).toBeGreaterThanOrEqual(from);
    from = at + 1;
  }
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
      expectInOrder(
        canaryLines(result.stdout),
        CANARIES.map((c) => `ok    ${c.gate}: ${c.fixture}`),
      );
      const out = lines(result.stdout);
      expect(out[out.length - 1]).toBe("All gate canaries passed.");
      expect(out[out.length - 2]).toBe("");
      expect(await readdir(tmp)).toEqual([]);
    });
  });

  it("REQ-038/S-1/AC-2 fails the canary of a bad fixture the gate passes, and still runs the others", async () => {
    await withTempDir(async (tmp) => {
      // the harness runs from the repository root (its completeness check reads the kernel under the current folder, REQ-038/S-2)
      await cp(join(repoRoot, "scripts"), join(tmp, "scripts"), { recursive: true });
      const checklist = join(tmp, "scripts", "canaries", "fixtures", "gates", "specs-bad-anchor", ".factory", "requests", "REQ-001", "checklists", "specs-S-1.yaml");
      const text = await readFile(checklist, "utf8");
      expect(text).toContain("#AC-9");
      await writeFile(checklist, text.split("#AC-9").join("#AC-1"));

      const result = await run("node", [join(tmp, "scripts", "gate-canaries.ts")], repoRoot, { FX_CANARY_KERNEL: KERNEL });

      expectInOrder(
        canaryLines(result.stdout),
        CANARIES.map((c) =>
          c.fixture === "specs-bad-anchor" ? "FAIL  gate specs: specs-bad-anchor (exit 0, expected 1)" : `ok    ${c.gate}: ${c.fixture}`,
        ),
      );
      const out = lines(result.stdout);
      expect(out[out.length - 1]).toBe("1 gate canary check(s) failed.");
      expect(result.code).toBe(1);
    });
  });

  it("REQ-038/S-1/AC-2 resolves a relative FX_CANARY_KERNEL against the harness's current folder", async () => {
    await withTempDir(async (tmp) => {
      const result = await run("node", ["scripts/gate-canaries.ts"], repoRoot, {
        TMPDIR: tmp,
        FX_CANARY_KERNEL: join("packages", "kernel", "src", "cli", "main.ts"),
      });

      expectInOrder(
        canaryLines(result.stdout),
        CANARIES.map((c) => `ok    ${c.gate}: ${c.fixture}`),
      );
      expect(result.code, result.stderr).toBe(0);
    });
  });

  it("REQ-038/S-1/AC-2 fails the canary of a missing fixture folder, and still runs the others and prints the summary", async () => {
    await withTempDir(async (tmp) => {
      await cp(join(repoRoot, "scripts"), join(tmp, "scripts"), { recursive: true });
      await rm(join(tmp, "scripts", "canaries", "fixtures", "gates", "spec-bad-no-then"), { recursive: true, force: true });

      const result = await run("node", [join(tmp, "scripts", "gate-canaries.ts")], repoRoot, { FX_CANARY_KERNEL: KERNEL });

      const got = canaryLines(result.stdout);
      // the canaries of S-1 come first, in table order; the ones S-2 adds follow them
      expect(got.length).toBeGreaterThanOrEqual(CANARIES.length);
      CANARIES.forEach((c, i) => {
        if (c.fixture === "spec-bad-no-then") expect(got[i]?.startsWith("FAIL  spec check: spec-bad-no-then (")).toBe(true);
        else expect(got[i]).toBe(`ok    ${c.gate}: ${c.fixture}`);
      });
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

      expectInOrder(
        canaryLines(result.stdout),
        CANARIES.map((c) =>
          "problem" in c
            ? `FAIL  ${c.gate}: ${c.fixture} (no ${c.problem} in the output)`
            : `FAIL  ${c.gate}: ${c.fixture} (exit 1, expected 0)`,
        ),
      );
      const out = lines(result.stdout);
      // 7 canaries of S-1, plus the 2 `gate build` canaries of REQ-038/S-2, which this stub fails too
      expect(out[out.length - 1]).toBe("9 gate canary check(s) failed.");
      expect(result.code).toBe(1);
    });
  });
});
