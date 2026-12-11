import { describe, expect, it } from "vitest";
import * as review from "../../../src/story/review.ts";
import type { Finding } from "../../../src/story/review.ts";

interface Replay {
  readonly exitCode: number;
  readonly timedOut: boolean;
}

interface Mutation {
  readonly tool: string;
  readonly command: string;
}

type FindingClass = "fix" | "unproven" | "advisory";

type Classify = (
  findings: readonly Finding[],
  replays: readonly Replay[],
  criteria: readonly string[],
  mutation?: Mutation,
) => readonly (Finding & { readonly class: FindingClass })[];

const { classifyFindings } = review as unknown as { readonly classifyFindings: Classify };

const AC1 = "REQ-010/S-1/AC-1";
const MUTATION: Mutation = { tool: "stryker", command: "pnpm mutation" };
const FAILED: Replay = { exitCode: 1, timedOut: false };

function finding(title: string, command: string): Finding {
  return { title, severity: "high", criterion: AC1, proof: { command, output: "failed" } };
}

describe("REQ-016/S-1 a mutation run is not a proof", () => {
  it("REQ-016/S-1/AC-1 classes are advisory, advisory and fix", () => {
    const findings = [
      finding("Stryker run", '! ./node_modules/.bin/stryker run --mutate "src/a.ts"'),
      finding("Mutation script", "pnpm mutation | grep Survived"),
      finding("Unit test", "pnpm vitest run test/unit/a.test.ts"),
    ];
    const result = classifyFindings(findings, [FAILED, FAILED, FAILED], [AC1], MUTATION);
    expect(result.map((item) => [item.title, item.class])).toEqual([
      ["Stryker run", "advisory"],
      ["Mutation script", "advisory"],
      ["Unit test", "fix"],
    ]);
  });

  it("REQ-016/S-1/AC-1 the tool counts only as a whole word", () => {
    const findings = [finding("Stryker word", "npx stryker run"), finding("Not the tool", "cat test/strykerish.txt")];
    const result = classifyFindings(findings, [FAILED, FAILED], [AC1], MUTATION);
    expect(result.map((item) => [item.title, item.class])).toEqual([
      ["Stryker word", "advisory"],
      ["Not the tool", "fix"],
    ]);
  });
});
