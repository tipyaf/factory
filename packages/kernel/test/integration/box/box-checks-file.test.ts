import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import boxConfig from "../../../../../vitest.integration.box.config.ts";
import linuxConfig from "../../../../../vitest.integration.linux.config.ts";
import { parseBoxChecks } from "../../../src/check/box-checks.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const INSTALL = "pnpm install --frozen-lockfile";

interface Workflow {
  readonly jobs: Readonly<Record<string, { readonly steps: readonly { readonly run?: string }[] }>>;
}

/** The jobs of the hosted CI that hold a part of the checks, in the order of the box. */
const PARTS = ["lint", "unit", "integration"] as const;

/** The `run` values of one part after its install step that start with `node ` or `pnpm `, in order. */
function partCommands(workflow: Workflow, part: string): readonly string[] {
  const runs = (workflow.jobs[part]?.steps ?? []).map((step) => step.run);
  const install = runs.indexOf(INSTALL);
  expect(install, part).toBeGreaterThanOrEqual(0);
  return runs
    .slice(install + 1)
    .filter((run): run is string => run !== undefined && (run.startsWith("node ") || run.startsWith("pnpm ")));
}

/** The commands of the hosted parts, those of the tests replaced by the one command of the box, where the first stood. */
async function hostedCommands(): Promise<readonly string[]> {
  const workflow = parse(await readFile(join(repoRoot, ".github/workflows/ci.yml"), "utf8")) as Workflow;
  const commands = PARTS.flatMap((part) => partCommands(workflow, part));
  const tests = /^node scripts\/check-(tests|platform-tests)\.ts$|^pnpm exec vitest run/;
  const first = commands.findIndex((run) => tests.test(run));
  expect(first).toBeGreaterThanOrEqual(0);
  return commands.flatMap((run, index) => (index === first ? ["pnpm test:box"] : tests.test(run) ? [] : [run]));
}

/** The commands of `checks` that no step of the hosted parts runs, each with the reason it is in the box only. */
const BOX_ONLY_CHECKS = [
  {
    command: "node packages/kernel/src/cli/main.ts check sast",
    reason: "hosted CI downloads no Opengrep (user, 2026-12-23) and runs CodeQL while the repository is public",
  },
];

/** The checks the kernel runs itself, each with the reason: the hosted check of a pull request that it stands for. */
const KERNEL_CHECKS = [
  { id: "secrets", reason: "job `secrets`, which stops on pull requests once the repository is private" },
  { id: "supply-chain", reason: "job `secrets`" },
  { id: "audit", reason: "job `secrets`" },
  { id: "gitleaks", reason: "job `secrets`" },
];

describe("box/checks.yaml", () => {
  it("REQ-048/S-1/AC-3 is valid and runs the commands of the hosted parts in order, with test:box for their tests, then the box-only checks", async () => {
    const result = parseBoxChecks(await readFile(join(repoRoot, "box/checks.yaml"), "utf8")) as Record<string, unknown>;
    expect(result["problems"]).toBeUndefined();
    const checks = result["checks"] as readonly { readonly command: string }[];
    const expected = await hostedCommands();
    expect(expected).toContain("pnpm test:box");
    expect(checks.map((check) => check.command)).toEqual([...expected, ...BOX_ONLY_CHECKS.map((check) => check.command)]);
  });

  it("declares exactly the kernel checks that stand for the hosted checks of a pull request", async () => {
    const result = parseBoxChecks(await readFile(join(repoRoot, "box/checks.yaml"), "utf8")) as Record<string, unknown>;
    const kernelChecks = result["kernelChecks"] as readonly { readonly id: string }[];
    expect(kernelChecks.map((check) => check.id)).toEqual(KERNEL_CHECKS.map((check) => check.id));
  });

  it("the box installs the Opengrep that the kernel pins for linux-arm64", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "packages/kernel/package.json"), "utf8")) as {
      readonly fx: { readonly opengrepVersion: string; readonly opengrepSha256: Record<string, string> };
    };
    const versions = (await readFile(join(repoRoot, "box/versions.env"), "utf8")).split("\n");
    expect(versions).toContain(`OPENGREP_VERSION=${manifest.fx.opengrepVersion}`);
    expect(versions).toContain(`OPENGREP_SHA256_ARM64=${manifest.fx.opengrepSha256["linux-arm64"] ?? "none"}`);
  });

  it("REQ-048/S-1/AC-3 test:box is test:linux with the box integration config", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as {
      readonly scripts: Record<string, string>;
    };
    const linux = manifest.scripts["test:linux"] ?? "";
    expect(linux).toContain("vitest.integration.linux.config.ts");
    expect(manifest.scripts["test:box"]).toBe(
      linux.replace("vitest.integration.linux.config.ts", "vitest.integration.box.config.ts"),
    );
  });

  it("REQ-048/S-1/AC-3 the box integration config excludes the host tests, last, after the Linux excludes", () => {
    const linuxExclude = linuxConfig.test?.exclude ?? [];
    expect(linuxExclude.length).toBeGreaterThan(0);
    expect(boxConfig.test?.exclude).toEqual([...linuxExclude, "packages/*/test/integration/host/**"]);
  });
});
