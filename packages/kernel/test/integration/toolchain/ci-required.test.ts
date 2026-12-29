import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { PART_PREFIX, REQUIRED_CHECK } from "../../../../../scripts/ci-infra-rerun.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

interface Step {
  readonly run?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly "continue-on-error"?: unknown;
}

interface Job {
  readonly name: string;
  readonly if?: string;
  readonly needs?: readonly string[];
  readonly steps: readonly Step[];
  readonly strategy?: { readonly "fail-fast"?: boolean; readonly matrix?: { readonly shard?: readonly number[] } };
  readonly "continue-on-error"?: unknown;
}

async function jobs(): Promise<Readonly<Record<string, Job>>> {
  return (parse(await readFile(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8")) as { jobs: Record<string, Job> }).jobs;
}

/** The job of the required check, by its name, with its id. */
async function required(): Promise<{ readonly id: string; readonly job: Job }> {
  const found = Object.entries(await jobs()).filter(([, job]) => job.name === REQUIRED_CHECK);
  expect(found).toHaveLength(1);
  const [id = "", job = { name: "", steps: [] }] = found[0] ?? [];
  return { id, job };
}

/** The exit code of the required check's script, as bash runs a step, with `results` as its list; undefined leaves it unset. */
async function exitCode(results: string | undefined): Promise<number | null> {
  const script = (await required()).job.steps[0]?.run ?? "";
  const env = results === undefined ? {} : { RESULTS: results };
  return spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], { env: { PATH: process.env["PATH"] ?? "", ...env } }).status;
}

/** A command without the `pnpm exec ` that CI puts before a command of a package script. */
function bare(command: string): string {
  return command.trim().replace(/^pnpm exec /, "");
}

describe("REQ-077 H-4 the required check of CI", () => {
  it("REQ-077 H-4 passes only when every part succeeded", async () => {
    expect(await exitCode("success")).toBe(0);
    expect(await exitCode("success,success,success")).toBe(0);
    for (const other of ["failure", "cancelled", "skipped", "neutral", "Success", ""]) {
      expect(await exitCode(other), other).toBe(1);
      expect(await exitCode(`success,${other},success`), other).toBe(1);
      expect(await exitCode(`success,success,${other}`), other).toBe(1);
      expect(await exitCode(`${other},success`), other).toBe(1);
    }
    expect(await exitCode("success success")).toBe(1);
    expect(await exitCode("success\nfailure")).toBe(1);
    expect(await exitCode(undefined)).toBe(1);
  });

  it("REQ-077 H-4 needs every job but the secret scan and itself, gets all their results, and no failure is let through", async () => {
    const all = await jobs();
    const { id, job } = await required();
    expect(job.if).toBe("always()");
    expect([...(job.needs ?? [])].sort()).toEqual(Object.keys(all).filter((other) => other !== "secrets" && other !== id).sort());
    expect(job.steps).toHaveLength(1);
    expect(job.steps[0]?.env).toEqual({ RESULTS: "${{ join(needs.*.result, ',') }}" });
    expect(job.steps[0]?.run).not.toContain("${{");
    for (const [other, candidate] of Object.entries(all)) {
      expect(candidate["continue-on-error"], other).toBeUndefined();
      for (const step of candidate.steps) expect(step["continue-on-error"], other).toBeUndefined();
    }
    for (const needed of job.needs ?? []) expect(all[needed]?.name.startsWith(PART_PREFIX), needed).toBe(true);
  });

  it("REQ-077 H-4 runs the integration files in parts 1 to N of N, each part to its end", async () => {
    const job = (await jobs())["integration"];
    const step = job?.steps.find((candidate) => candidate.run?.includes("--shard=") === true);
    const divisor = Number(/--shard="\$SHARD\/(\d+)"/.exec(step?.run ?? "")?.[1]);
    expect(divisor).toBe(3);
    expect(step?.env).toEqual({ SHARD: "${{ matrix.shard }}" });
    expect(job?.strategy?.["fail-fast"]).toBe(false);
    expect(job?.strategy?.matrix).toEqual({ shard: Array.from({ length: divisor }, (_, index) => index + 1) });
  });

  it("REQ-077 H-4 runs each command of test:linux exactly once, the integration command as its parts", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { readonly scripts: Readonly<Record<string, string>> };
    const commands = (manifest.scripts["test:linux"] ?? "").split("&&").map(bare);
    expect(commands).toContain("vitest run -c vitest.integration.linux.config.ts");
    const steps = Object.values(await jobs()).flatMap((job) => job.steps.map((step) => bare(step.run ?? "")));
    for (const command of commands) {
      const expected = command === "vitest run -c vitest.integration.linux.config.ts" ? `${command} --shard="$SHARD/3"` : command;
      expect(steps.filter((run) => run === expected), command).toHaveLength(1);
    }
    // And no other run of the integration files, with another filter.
    expect(steps.filter((run) => run.startsWith("vitest run")).sort()).toEqual(['vitest run -c vitest.integration.linux.config.ts --shard="$SHARD/3"', "vitest run"].sort());
  });
});
