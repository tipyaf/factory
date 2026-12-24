import { describe, expect, it } from "vitest";
import { auditSandbox, installSandbox } from "../../../src/check/box-install.ts";
import { gitleaksArgs, gitleaksProblems, kernelCheckStatus } from "../../../src/check/box-kernel.ts";

const HOME = "/var/lib/factory-ci";
const WORK = `${HOME}/work/${"a".repeat(40)}.kernel/audit`;
const SECRETS = "/etc/factory-box/secrets";
const INPUT = { pnpm: "/usr/local/bin/pnpm", work: WORK, home: HOME, socket: `${HOME}/work/${"a".repeat(40)}.proxy/registry.sock` };

const SCANNED = "10:00AM INF 3 commits scanned.";
const CLEAN = `${SCANNED}\n10:00AM INF scanned ~120 bytes (120 bytes) in 20ms\n10:00AM INF no leaks found\n`;
const FOUND = `${SCANNED}\n10:00AM WRN leaks found: 2\n`;

type Result = Readonly<Record<string, unknown>>;

function codes(code: number, log: string): string[] {
  return gitleaksProblems({ code, log }).map((problem: { readonly code: string }) => problem.code);
}

describe("REQ-062/S-3 what gitleaks is given and how its log is judged", () => {
  it("REQ-062/S-3/AC-2 gives gitleaks the range from main on the git folder, and passes only a clean, whole run", () => {
    expect(gitleaksArgs({ clone: "/srv/repo", main: "1".repeat(40), sha: "2".repeat(40), config: "/srv/k/gitleaks.toml" })).toEqual([
      "git",
      `--log-opts=-m ${"1".repeat(40)}..${"2".repeat(40)}`,
      "--redact",
      "--no-banner",
      "--no-color",
      "--ignore-gitleaks-allow",
      "--config",
      "/srv/k/gitleaks.toml",
      "/srv/repo/.git",
    ]);
    expect(gitleaksProblems({ code: 0, log: CLEAN })).toEqual([]);
    expect(gitleaksProblems({ code: 0, log: CLEAN.replace("3 commits", "0 commits") })).toEqual([]);

    const check = { id: "gitleaks", timeoutMin: 7 } as const;
    expect(kernelCheckStatus(check, { problems: [], timedOut: false })).toEqual({ state: "success", context: "factory-box/gitleaks", description: "passed" });
  });

  it("REQ-062/S-3/AC-2 refuses a run with leaks, an error line, another exit code or no count of commits, and shows no log text", () => {
    expect(codes(1, FOUND)).toEqual(["GITLEAKS_FOUND"]);
    const failed: Readonly<Record<string, readonly [code: number, log: string]>> = {
      "an ERR line": [0, `10:00AM ERR failed to scan Git repository\n${CLEAN}`],
      "an FTL line": [0, `${CLEAN}10:00AM FTL unable to load the config\n`],
      "no count of commits": [0, "10:00AM INF no leaks found\n"],
      "an empty log": [0, ""],
      "a clean log with code 1": [1, CLEAN],
    };
    for (const [name, [code, log]] of Object.entries(failed)) expect(codes(code, log), name).toEqual(["GITLEAKS_FAILED"]);

    const marker = "text-of-the-commit";
    for (const log of [`${marker}\n${FOUND}${marker}\n`, `10:00AM ERR ${marker}\n${CLEAN}`]) {
      const problems = gitleaksProblems({ code: 1, log });
      expect(problems).toHaveLength(1);
      expect(JSON.stringify(problems)).not.toContain(marker);
    }

    const check = { id: "gitleaks", timeoutMin: 7 } as const;
    const failure = (description: string) => ({ state: "failure", context: "factory-box/gitleaks", description });
    expect(kernelCheckStatus(check, { problems: gitleaksProblems({ code: 1, log: FOUND }), timedOut: false })).toEqual(failure("failed: GITLEAKS_FOUND (1 problems)"));
    expect(kernelCheckStatus(check, { problems: [], timedOut: true })).toEqual(failure("timed out after 7 min"));
  });
});

describe("REQ-062/S-3 the sandbox of the audit", () => {
  it("REQ-062/S-3/AC-2 gives on linux the arguments and environment of the install sandbox, without a store, for the audit command", () => {
    const store = "/srv/store";
    const install = installSandbox({ ...INPUT, store }, "linux") as Result;
    const installArgs = install["argv"] as string[];
    const sandbox = installArgs.slice(0, installArgs.indexOf(INPUT.pnpm));
    sandbox.splice(sandbox.indexOf(store) - 1, 3);

    const result = auditSandbox(INPUT, "linux") as Result;
    expect(result["problems"]).toBeUndefined();
    const argv = result["argv"] as string[];
    expect(argv).toEqual([
      ...sandbox,
      INPUT.pnpm, "audit", "--json", "--audit-level", "low",
      "--config.manage-package-manager-versions=false", "--registry=https://registry.npmjs.org/",
    ]);
    expect(argv).toContain("--unshare-all");
    expect(argv[argv.indexOf(SECRETS) - 1]).toBe("--tmpfs");
    const binds = argv.flatMap((arg, index) => (arg === "--bind" ? [argv.slice(index + 1, index + 3)] : []));
    expect(binds).toEqual([[WORK, WORK]]);
    expect(result["env"]).toEqual(install["env"]);
  });

  it("REQ-062/S-3/AC-2 refuses another platform, an invalid field and a work folder in the secrets folder, with no arguments", () => {
    const cases: readonly (readonly [Partial<typeof INPUT>, string])[] = [
      [{ pnpm: "pnpm" }, "pnpm"],
      [{ pnpm: `${WORK}/pnpm` }, "pnpm"],
      [{ work: `${HOME}/work/../x` }, "work"],
      [{ work: `${SECRETS}/audit` }, "work"],
      [{ work: "/etc/factory-box" }, "work"],
      [{ home: "var/lib" }, "home"],
      [{ socket: "/" }, "socket"],
    ];
    for (const [change, field] of cases) {
      const result = auditSandbox({ ...INPUT, ...change }, "linux") as Result;
      const problems = (result["problems"] ?? []) as readonly { readonly message: string }[];
      expect(problems.map((problem) => problem.message), JSON.stringify(change)).toEqual([`${field} is not valid`]);
      expect(result["argv"], JSON.stringify(change)).toBeUndefined();
    }
    const darwin = auditSandbox(INPUT, "darwin") as Result;
    expect(darwin["problems"]).toHaveLength(1);
    expect(darwin["argv"]).toBeUndefined();
  });
});
