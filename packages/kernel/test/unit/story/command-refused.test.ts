import { describe, expect, it } from "vitest";
import * as fix from "../../../src/story/fix.ts";
import * as green from "../../../src/story/green.ts";
import type { Finding } from "../../../src/story/review.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
  readonly line: number;
}

interface Replay {
  readonly exitCode: number;
  readonly timedOut: boolean;
  readonly output?: string;
}

type RefusedProofs = (findings: readonly Finding[], replays: readonly Replay[]) => readonly Problem[];

const { refusedProofs } = fix as unknown as { readonly refusedProofs: RefusedProofs };
const { REFUSED_EXIT } = green as unknown as { readonly REFUSED_EXIT: number };

function finding(title: string, command: string): Finding {
  return { title, severity: "high", criterion: "REQ-010/S-1/AC-1", proof: { command, output: "failed" } };
}

describe("REQ-054/S-1 the pure rules read 126 as a refusal", () => {
  it("REQ-054/S-1/AC-1 a refused check gives its own problems after its GREEN_CHECK_FAILED", () => {
    const refused = { code: "TEST_RUN_REFUSED", message: "the unit test command was refused (exit 126): SANDBOX: no", line: 1 };
    const checks = [
      { name: "story tests", ok: false, output: "SANDBOX: no", problems: [refused] },
      { name: "pnpm lint", ok: false, output: "x" },
    ];
    expect(green.checkProblems(checks)).toEqual([
      { code: "GREEN_CHECK_FAILED", message: "story tests fails", line: 1 },
      refused,
      { code: "GREEN_CHECK_FAILED", message: "pnpm lint fails", line: 1 },
    ]);
  });

  it("REQ-054/S-1/AC-1 only the replay that ends with 126 is a refused proof", () => {
    expect(REFUSED_EXIT).toBe(126);
    const findings = [finding("Blocked", "sh proof.sh"), finding("Reproduced", "exit 1")];
    const reproduced = { exitCode: 1, timedOut: false, output: "expected 3" };
    expect(refusedProofs(findings, [{ exitCode: 126, timedOut: false, output: "SANDBOX: no" }, reproduced])).toEqual([
      { code: "PROOF_REFUSED", message: 'the proof of "Blocked" was refused (exit 126): sh proof.sh\nSANDBOX: no', line: 1 },
    ]);
    // without output the message has no second line
    expect(refusedProofs(findings, [{ exitCode: 126, timedOut: false }, reproduced])).toEqual([
      { code: "PROOF_REFUSED", message: 'the proof of "Blocked" was refused (exit 126): sh proof.sh', line: 1 },
    ]);
  });
});
