import { describe, expect, it, vi } from "vitest";
import { parseBoxChecks } from "../../../src/check/box-checks.ts";

const CODE = "BOX_CHECKS_INVALID";
const NOT_YAML = "box/checks.yaml is not valid YAML";
const KEYS = "the file must hold exactly the keys version, branches and checks";
const BRANCHES = "branches must be a list of 1 to 20 prefixes like fx/";
const CHECK_1_ID = "check 1: id must match ^[a-z0-9][a-z0-9.-]{0,39}$ and not be gate";
const CHECK_1_COMMAND =
  "check 1: command must be words of [A-Za-z0-9_./:=@+-] separated by one space, at most 200 characters";
const CHECK_1_TIMEOUT = "check 1: timeout_min must be a whole number from 1 to 60";

const VALID =
  "version: 1\nbranches: [fx/, claude/]\nchecks:\n  - id: lint\n    command: pnpm lint\n    timeout_min: 5\n" +
  "  - id: unit.fast\n    command: node scripts/x.ts --dry-run\n    timeout_min: 60\n";

const KERNEL = "kernel_checks:\n  - id: secrets\n    timeout_min: 1\n  - id: audit\n    timeout_min: 60\n";

/** AC-1's text with its first `from` replaced by `to`. */
function edited(from: string, to: string): string {
  expect(VALID).toContain(from);
  return VALID.replace(from, to);
}

/** The keys of the result and its problems as code and message. */
function refusal(text: string): { readonly keys: readonly string[]; readonly problems: readonly object[] } {
  const result = parseBoxChecks(text) as Record<string, unknown>;
  const problems = (result["problems"] ?? []) as readonly { readonly code: string; readonly message: string }[];
  return {
    keys: Object.keys(result).filter((key) => result[key] !== undefined),
    problems: problems.map((problem) => ({ code: problem.code, message: problem.message })),
  };
}

function expectRefused(cases: readonly (readonly [string, string])[]): void {
  for (const [text, message] of cases) {
    expect(refusal(text), JSON.stringify(text)).toEqual({ keys: ["problems"], problems: [{ code: CODE, message }] });
  }
}

describe("parseBoxChecks", () => {
  it("REQ-048/S-1/AC-1 gives the branches and the checks of a valid file in file order", () => {
    const result = parseBoxChecks(VALID) as Record<string, unknown>;
    expect(result["problems"]).toBeUndefined();
    expect(result["branches"]).toEqual(["fx/", "claude/"]);
    expect(result["checks"]).toEqual([
      { id: "lint", command: "pnpm lint", timeoutMin: 5 },
      { id: "unit.fast", command: "node scripts/x.ts --dry-run", timeoutMin: 60 },
    ]);
  });

  it("REQ-048/S-1/AC-2 refuses a file that is not YAML, has a wrong version, wrong keys or no checks", () => {
    expectRefused([
      ["checks: [", NOT_YAML],
      ["", NOT_YAML],
      [edited("version: 1", "version: 2"), "version must be 1"],
      [`${VALID}extra: 1\n`, KEYS],
      [edited("branches: [fx/, claude/]\n", ""), KEYS],
      ["version: 1\nbranches: [fx/]\nchecks: []\n", "checks must be a list of 1 to 20 checks"],
    ]);
    // All problems of one text, in file order: here checks, then branches, then version.
    expect(refusal("checks: []\nbranches: []\nversion: 2\n")).toEqual({
      keys: ["problems"],
      problems: [
        { code: CODE, message: "checks must be a list of 1 to 20 checks" },
        { code: CODE, message: BRANCHES },
        { code: CODE, message: "version must be 1" },
      ],
    });
  });

  it("REQ-048/S-1/AC-2 refuses an empty, malformed or repeated branch prefix", () => {
    expectRefused([
      [edited("branches: [fx/, claude/]", "branches: []"), BRANCHES],
      [edited("branches: [fx/, claude/]", "branches: [fx]"), BRANCHES],
      [edited("branches: [fx/, claude/]", "branches: [fx/, fx/]"), "branch prefix fx/ is used twice"],
    ]);
  });

  it("REQ-048/S-1/AC-2 refuses a check with an extra key, a bad or repeated id, or a timeout out of 1 to 60", () => {
    expectRefused([
      [edited("timeout_min: 5\n", "timeout_min: 5\n    shell: bash\n"), "check 1 must hold exactly the keys id, command and timeout_min"],
      [edited("id: unit.fast", "id: lint"), "check 2: id lint is used twice"],
      [edited("id: lint", "id: gate"), CHECK_1_ID],
      [edited("id: lint", "id: Lint"), CHECK_1_ID],
      [edited("timeout_min: 5", "timeout_min: 0"), CHECK_1_TIMEOUT],
      [edited("timeout_min: 5", "timeout_min: 61"), CHECK_1_TIMEOUT],
      [edited("timeout_min: 5", "timeout_min: 1.5"), CHECK_1_TIMEOUT],
    ]);
  });

  it("REQ-048/S-1/AC-2 refuses a command with shell syntax or a double space (canary: no shell)", () => {
    expectRefused([
      [edited("command: pnpm lint", "command: pnpm test && curl x"), CHECK_1_COMMAND],
      [edited("command: pnpm lint", "command: pnpm  lint"), CHECK_1_COMMAND],
    ]);
    // An unresolved YAML tag is refused, never dropped, and the pure parser emits no process warning.
    const emitWarning = vi.spyOn(process, "emitWarning");
    try {
      expectRefused([[edited("command: pnpm lint", "command: !shell pnpm lint"), NOT_YAML]]);
      expect(emitWarning).not.toHaveBeenCalled();
    } finally {
      emitWarning.mockRestore();
    }
  });

  it("REQ-062/S-3/AC-1 gives the kernel checks in file order, and none for a file without the key", () => {
    const result = parseBoxChecks(`${VALID}${KERNEL}`) as Record<string, unknown>;
    expect(result["problems"]).toBeUndefined();
    expect(result["kernelChecks"]).toEqual([
      { id: "secrets", timeoutMin: 1 },
      { id: "audit", timeoutMin: 60 },
    ]);
    expect(result["checks"]).toHaveLength(2);

    const without = parseBoxChecks(VALID) as Record<string, unknown>;
    expect(without["problems"]).toBeUndefined();
    expect(without["kernelChecks"]).toEqual([]);
  });

  it("REQ-062/S-3/AC-1 refuses a kernel check outside the closed list, with a command, a repeated id or a bad timeout", () => {
    // The control: the file every case below starts from is valid, so each refusal is for its own fault.
    expect((parseBoxChecks(`${VALID}${KERNEL}`) as Record<string, unknown>)["problems"]).toBeUndefined();
    const cases: Readonly<Record<string, string>> = {
      "an unknown id": KERNEL.replace("id: audit", "id: sast"),
      "an id with another case": KERNEL.replace("id: audit", "id: Audit"),
      "a command": `${KERNEL}    command: pnpm audit\n`,
      "an id used twice": KERNEL.replace("id: audit", "id: secrets"),
      "an empty list": "kernel_checks: []\n",
      "not a list": "kernel_checks: secrets\n",
      "no timeout": "kernel_checks:\n  - id: secrets\n",
      "a timeout of 61": KERNEL.replace("timeout_min: 60", "timeout_min: 61"),
      "a timeout of 0": KERNEL.replace("timeout_min: 60", "timeout_min: 0"),
      "a timeout that is not whole": KERNEL.replace("timeout_min: 60", "timeout_min: 1.5"),
    };
    const refused = Object.entries(cases).map(([name, kernel]) => [name, `${VALID}${kernel}`] as const);
    for (const [name, text] of [...refused, ["an id of checks", `${edited("id: lint", "id: audit")}${KERNEL}`] as const]) {
      const result = parseBoxChecks(text) as Record<string, unknown>;
      const problems = (result["problems"] ?? []) as readonly { readonly code: string; readonly message: string }[];
      expect(new Set(problems.map((problem) => problem.code)), name).toEqual(new Set([CODE]));
      expect(problems.map((problem) => problem.message), name).not.toContain(KEYS);
      expect(result["kernelChecks"], name).toBeUndefined();
    }
    expectRefused([[`${VALID}${KERNEL}extra: 1\n`, KEYS]]);
  });
});
