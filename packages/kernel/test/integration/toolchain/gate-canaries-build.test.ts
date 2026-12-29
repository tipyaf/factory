import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const KERNEL = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

/** The canaries on a `bad-*` fixture of an `fx` gate, after REQ-038/S-2. */
const BAD_FX_CANARIES = [
  { gate: "spec check", fixture: "spec-bad-no-then" },
  { gate: "gate specs", fixture: "specs-bad-anchor" },
  { gate: "gate specs", fixture: "specs-bad-item" },
  { gate: "check coverage", fixture: "coverage-bad-untested" },
  { gate: "gate build", fixture: "build-bad-no-specs" },
] as const;

/** A canary entry of the harness table whose gate is `gate build`, written on one line or several. */
const GATE_BUILD_ENTRY = /\{[^{}]*gate:\s*["']gate build["'][^{}]*\},?/g;

function lines(stdout: string): string[] {
  return stdout.replace(/\n+$/, "").split("\n");
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-canary-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Copies the repository's `scripts/` into `tmp` and drops the `gate build` entries `drop` selects from its harness table. */
async function copyHarnessWithout(tmp: string, drop: (entry: string) => boolean): Promise<{ harness: string; dropped: number }> {
  await cp(join(repoRoot, "scripts"), join(tmp, "scripts"), { recursive: true });
  const harness = join(tmp, "scripts", "gate-canaries.ts");
  const text = await readFile(harness, "utf8");
  let dropped = 0;
  const edited = text.replace(GATE_BUILD_ENTRY, (entry) => {
    if (!drop(entry)) return entry;
    dropped += 1;
    return "";
  });
  await writeFile(harness, edited);
  return { harness, dropped };
}

interface Step {
  readonly run?: string;
}

interface Workflow {
  readonly jobs: Readonly<Record<string, { readonly needs?: readonly string[]; readonly steps: readonly Step[] }>>;
}

describe("REQ-038/S-2 build-side canaries, completeness and CI", () => {
  it("REQ-038/S-2/AC-1 passes the build-side and test-check canaries on the real kernel, with every gate covered", async () => {
    await withTempDir(async (tmp) => {
      const result = await run("node", ["scripts/gate-canaries.ts"], repoRoot, { TMPDIR: tmp });

      const out = lines(result.stdout);
      expect(out).toContain("ok    gate build: build-good");
      expect(out).toContain("ok    gate build: build-bad-no-specs");
      expect(out).toContain("ok    test check TST-003: test-checks-good");
      expect(out).toContain("ok    test check TST-003: test-checks-bad-skip");
      expect(out.filter((line) => line.includes("no good canary") || line.includes("no bad canary"))).toEqual([]);
      expect(result.code, result.stdout + result.stderr).toBe(0);
    });
  });

  it("REQ-038/S-2/AC-2 fails every bad fx canary, the build one included, when a stub fx passes everything", async () => {
    await withTempDir(async (tmp) => {
      const stub = join(tmp, "stub-kernel.mjs");
      await writeFile(stub, 'process.stdout.write(JSON.stringify({ problems: [] }) + "\\n");\nprocess.exitCode = 0;\n');

      const result = await run("node", ["scripts/gate-canaries.ts"], repoRoot, { FX_CANARY_KERNEL: stub });

      const out = lines(result.stdout);
      for (const canary of BAD_FX_CANARIES) {
        expect(out).toContain(`FAIL  ${canary.gate}: ${canary.fixture} (exit 0, expected 1)`);
      }
      expect(out[out.length - 1]).toBe("5 gate canary check(s) failed.");
      expect(result.code).toBe(1);
    });
  });

  it("REQ-038/S-2/AC-3 reports a gate with no canary as lacking both a good and a bad one", async () => {
    await withTempDir(async (tmp) => {
      const { harness, dropped } = await copyHarnessWithout(tmp, () => true);
      expect(dropped).toBe(2);

      const result = await run("node", [harness], repoRoot, { FX_CANARY_KERNEL: KERNEL });

      const out = lines(result.stdout);
      expect(out).toContain("FAIL  gate build: no good canary");
      expect(out).toContain("FAIL  gate build: no bad canary");
      expect(result.code).toBe(1);
    });
  });

  it("REQ-038/S-2/AC-3 reports a gate that keeps its good canary and lacks a bad one", async () => {
    await withTempDir(async (tmp) => {
      const { harness, dropped } = await copyHarnessWithout(tmp, (entry) => entry.includes("build-bad-no-specs"));
      expect(dropped).toBe(1);

      const result = await run("node", [harness], repoRoot, { FX_CANARY_KERNEL: KERNEL });

      const out = lines(result.stdout);
      expect(out).toContain("ok    gate build: build-good");
      expect(out).toContain("FAIL  gate build: no bad canary");
      expect(out).not.toContain("FAIL  gate build: no good canary");
      expect(result.code).toBe(1);
    });
  });

  it("REQ-038/S-2/AC-4 a job the required check needs runs the harness after the frozen install", async () => {
    const { jobs } = parse(await readFile(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8")) as Workflow;
    const command = "node scripts/gate-canaries.ts";
    const [id, job] = Object.entries(jobs).find(([, candidate]) => candidate.steps.some((step) => step.run?.trim() === command)) ?? ["", { steps: [] }];
    // CI runs its parts side by side (REQ-077 H-4): the harness and the tests are both needed by the required check, with no order between them.
    expect(jobs["suite"]?.needs).toContain(id);
    const index = (run: string): number => job.steps.findIndex((step) => step.run?.trim() === run);
    expect(index("pnpm install --frozen-lockfile")).toBeGreaterThanOrEqual(0);
    expect(index(command)).toBeGreaterThan(index("pnpm install --frozen-lockfile"));
  });
});
