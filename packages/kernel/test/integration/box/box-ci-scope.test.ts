import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runBoxCi } from "../../../src/loop/box-ci.ts";
import { type KernelRepo, withKernelRepo } from "../../support/box-kernel-repo.ts";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";

const TOKEN = ["github", "pat", "T".repeat(82)].join("_");
const TABLE_PATH = ".factory/check-scope.yaml";
const ONLY_DOCUMENTS = "not needed: only documents changed";
const NOT_STARTED = "not needed: no changed file starts it";
const CLEAN_AUDIT = JSON.stringify({ advisories: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } });

const CHECKS = [
  "version: 1",
  "branches: [fx/]",
  "checks:",
  ...["a", "b"].flatMap((id) => [`  - id: ${id}`, `    command: node ${id}.js`, "    timeout_min: 5"]),
  "",
].join("\n");
const KERNEL_CHECKS = ["kernel_checks:", ...["secrets", "audit", "gitleaks", "supply-chain"].flatMap((id) => [`  - id: ${id}`, "    timeout_min: 5"]), ""].join("\n");

/** An origin with four kernel checks, whose table calls `docs/` and `.github/` documents. */
const DOCUMENTS_MAIN: Readonly<Record<string, string>> = {
  "box/checks.yaml": `${CHECKS}${KERNEL_CHECKS}`,
  "package.json": `${JSON.stringify({ name: "t", private: true })}\n`,
  "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
  "pnpm-workspace.yaml": "packages:\n  - packages/*\nminimumReleaseAge: 4320\nonlyBuiltDependencies: []\n",
  ".gitleaks.toml": 'title = "main"\n',
  "docs/guide-a.md": "one\n",
  [TABLE_PATH]: `format: 1
documents:
  - path: docs/
  - path: .github/
checks:
  - ids: [secrets, audit, gitleaks]
    starts: always
  - ids: [supply-chain]
    starts: ["**/package.json", pnpm-lock.yaml]
  - ids: [a, b]
    starts: code
`,
};

/** A table where `a` starts on `src/` and on the table itself, and `b` on `startOfB`. */
const codeTable = (startOfB: string): string => `format: 1
documents:
  - path: docs/
checks:
  - ids: [a]
    starts: [src/, .factory/]
  - ids: [b]
    starts: [${startOfB}]
`;

const NO_TABLE_MAIN: Readonly<Record<string, string>> = {
  "box/checks.yaml": CHECKS,
  "package.json": `${JSON.stringify({ name: "t", private: true })}\n`,
  "docs/guide-a.md": "one\n",
};
const CODE_MAIN: Readonly<Record<string, string>> = { ...NO_TABLE_MAIN, [TABLE_PATH]: codeTable(".github/") };
/** A change of code whose own table would start `b`. */
const CODE_CHANGE: Readonly<Record<string, string>> = { "src/a.txt": "a\n", [TABLE_PATH]: codeTable("src/") };

interface Status {
  readonly state: "error" | "failure" | "pending" | "success";
  readonly context: string;
  readonly description: string;
}

interface RecordedCheck {
  readonly id: string;
  readonly state: string;
  readonly not_needed?: boolean;
}

interface BoxRun {
  readonly exit: number;
  readonly codes: readonly string[];
  /** The programs that ran, in order. */
  readonly programs: readonly string[];
  /** The programs and the statuses that are not pending, in order. */
  readonly timeline: readonly string[];
  /** The last state and description of each context, without the prefix of the context. */
  readonly last: Readonly<Record<string, string>>;
  /** The work clone was there at the moment of at least one status. */
  readonly cloned: boolean;
  readonly line: string;
  readonly record: { readonly install: unknown; readonly checks: readonly RecordedCheck[] };
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/** Runs `fx box ci` on `sha` with ports that never reach the network; the install ends with `installCode`. */
async function runOn(repo: KernelRepo, sha: string, installCode = 0): Promise<BoxRun> {
  const programs: string[] = [];
  const timeline: string[] = [];
  const last: Record<string, string> = {};
  let cloned = false;
  const ran = (program: string): void => {
    programs.push(program);
    timeline.push(`run ${program}`);
  };
  const ports = {
    readToken: () => Promise.resolve({ token: TOKEN }),
    post: async ({ state, context, description }: Status) => {
      const id = context.replace(/^factory-box\//, "");
      last[id] = `${state} ${description}`;
      if (state !== "pending") timeline.push(`${id} ${state} ${description}`);
      cloned ||= await exists(join(repo.workParent, sha));
      return { ok: true as const };
    },
    install: () => {
      ran("install");
      return Promise.resolve({ code: installCode, timedOut: false, tunnels: 0, refused: 0 });
    },
    runCheck: (check: { readonly id: string }) => {
      ran(`check ${check.id}`);
      return Promise.resolve({ code: 0, timedOut: false, output: "" });
    },
    now: () => "2026-12-20T10:00:00.000Z",
    bootId: () => "0f8fad5b-d9cb-469f-a165-70867728950e",
    pidAlive: () => false,
    kernel: {
      audit: () => {
        ran("audit");
        return Promise.resolve({ report: CLEAN_AUDIT, timedOut: false });
      },
      gitleaks: () => {
        ran("gitleaks");
        return Promise.resolve({ code: 0, log: "10:00AM INF 1 commits scanned.\n10:00AM INF no leaks found\n", timedOut: false });
      },
    },
  };
  const result = await runBoxCi({ sha, repo: { owner: "tipyaf", repo: "factory" }, clone: repo.clone, workParent: repo.workParent, results: repo.results }, ports);
  const line = (await readFile(join(repo.results, `${sha}.jsonl`), "utf8")).trim().split("\n").at(-1) ?? "";
  return {
    exit: result.exit,
    codes: result.problems.map((problem) => problem.code),
    programs,
    timeline,
    last,
    cloned,
    line,
    record: JSON.parse(line) as BoxRun["record"],
  };
}

const notNeeded = (id: string) => ({ id, state: "success", not_needed: true });
const byId = (checks: readonly RecordedCheck[]): Record<string, RecordedCheck> => Object.fromEntries(checks.map((check) => [check.id, check]));

describe("REQ-067/S-3 fx box ci follows the table of main", () => {
  it("REQ-067/S-3/AC-2 a commit of documents runs the kernel checks that always start, with no install and no work clone", async () => {
    await withKernelRepo(DOCUMENTS_MAIN, async (repo) => {
      const sha = await repo.commit("fx/docs", "main", { "docs/guide-a.md": "two\n" });
      const run = await runOn(repo, sha);
      expect(run.programs).toEqual(["audit", "gitleaks"]);
      expect(run.cloned).toBe(false);
      expect(run.last).toEqual({
        secrets: "success passed",
        audit: "success passed",
        gitleaks: "success passed",
        "supply-chain": `success ${ONLY_DOCUMENTS}`,
        a: `success ${ONLY_DOCUMENTS}`,
        b: `success ${ONLY_DOCUMENTS}`,
        gate: `success 3 checks passed, 3 not needed on main ${repo.main.slice(0, 7)}`,
      });
      expect(run.exit).toBe(0);
      // The checks left out have their status before any other check runs.
      expect(new Set(run.timeline.slice(0, 3))).toEqual(new Set(["supply-chain", "a", "b"].map((id) => `${id} success ${ONLY_DOCUMENTS}`)));

      expect(run.line).toContain('"install":null');
      expect(run.record.checks).toHaveLength(6);
      const recorded = byId(run.record.checks);
      for (const id of ["supply-chain", "a", "b"]) expect(recorded[id]).toEqual(notNeeded(id));
      for (const id of ["secrets", "audit", "gitleaks"]) {
        expect(recorded[id]?.state, id).toBe("success");
        expect(recorded[id], id).not.toHaveProperty("not_needed");
      }
    });
  });

  it("REQ-067/S-3/AC-2 a document cannot hide a secret, and a table cannot make a document of a workflow", async () => {
    await withKernelRepo(DOCUMENTS_MAIN, async (repo) => {
      const leak = await runOn(repo, await repo.commit("fx/leak", "main", { "docs/guide-a.md": `${GITHUB_SECRET}\n` }));
      const workflow = await runOn(repo, await repo.commit("fx/workflow", "main", { ".github/workflows/ci.yml": "on: push\n" }));

      expect(workflow.codes).toContain("BOX_CI_WORKFLOWS");
      expect(workflow.exit).toBe(1);
      expect(workflow.programs).toEqual([]);
      const { gate, ...checks } = workflow.last;
      expect(gate).toMatch(/^failure /);
      expect(checks).toEqual(Object.fromEntries(["secrets", "audit", "gitleaks", "supply-chain", "a", "b"].map((id) => [id, "error not run: needs the user"])));
      expect(workflow.timeline.join("\n")).not.toContain("not needed");
      expect(workflow.line).not.toContain("not_needed");

      expect(leak.codes).toContain("SECRET_FOUND");
      expect(leak.last["secrets"]).toMatch(/^failure /);
      expect(leak.last["gate"]).toBe(`failure 1 of 3 checks failed, 3 not needed on main ${repo.main.slice(0, 7)}`);
      expect(leak.exit).toBe(1);
      expect(leak.programs).toEqual(["audit", "gitleaks"]);
    });
  });

  it("REQ-067/S-3/AC-3 a commit of code runs what the table of main starts, and a failed install keeps the status of the others", async () => {
    await withKernelRepo(CODE_MAIN, async (repo) => {
      const sha = await repo.commit("fx/code", "main", CODE_CHANGE);
      const passed = await runOn(repo, sha);
      expect(passed.programs).toEqual(["install", "check a"]);
      expect(passed.last).toEqual({
        a: "success passed",
        b: `success ${NOT_STARTED}`,
        gate: `success 1 checks passed, 1 not needed on main ${repo.main.slice(0, 7)}`,
      });
      expect(passed.exit).toBe(0);
      expect(byId(passed.record.checks)["b"]).toEqual(notNeeded("b"));

      const failed = await runOn(repo, sha, 1);
      expect(failed.programs).toEqual(["install"]);
      expect(failed.last["a"]).toBe("error not run: install failed");
      expect(failed.last["b"]).toBe(`success ${NOT_STARTED}`);
      expect(failed.last["gate"]).toMatch(/^failure /);
      expect(failed.exit).toBe(1);
      const recorded = byId(failed.record.checks);
      expect(recorded["a"]?.state).toBe("error");
      expect(recorded["b"]).toEqual(notNeeded("b"));
    });
  });

  it("REQ-067/S-3/AC-3 everything runs while main has no table or one that cannot be read, and only what a valid one starts afterwards", async () => {
    const expectWhole = (run: BoxRun, main: string): void => {
      expect(run.programs).toEqual(["install", "check a", "check b"]);
      expect(run.last).toEqual({ a: "success passed", b: "success passed", gate: `success 2 checks passed on main ${main.slice(0, 7)}` });
      expect(run.exit).toBe(0);
      expect(run.record.checks.map(({ id }) => id)).toEqual(["a", "b"]);
      expect(run.line).not.toContain("not_needed");
    };
    await withKernelRepo(NO_TABLE_MAIN, async (repo) => {
      // The commit brings a table: it does not stand in for the missing one of main.
      expectWhole(await runOn(repo, await repo.commit("fx/code", "main", CODE_CHANGE)), repo.main);

      const invalid = await repo.commit("main", repo.main, { [TABLE_PATH]: codeTable(".github/").replace("format: 1", "format: 2") });
      expectWhole(await runOn(repo, await repo.commit("fx/invalid", invalid, { "docs/guide-a.md": "two\n" })), invalid);

      const valid = await repo.commit("main", invalid, { [TABLE_PATH]: codeTable(".github/") });
      const chosen = await runOn(repo, await repo.commit("fx/valid", valid, { "src/a.txt": "a\n" }));
      expect(chosen.programs).toEqual(["install", "check a"]);
      expect(chosen.last["gate"]).toBe(`success 1 checks passed, 1 not needed on main ${valid.slice(0, 7)}`);
    });
  });
});
