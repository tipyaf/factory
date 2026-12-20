import { describe, expect, it } from "vitest";
import { planRetry, storyBodyChanged, storyBodyFingerprint } from "../../../src/story/retry.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const AT = "2026-12-07T12:00:00.000Z";
const REASON = "the story text was amended";
const PROBLEM = { path: "", line: 1, code: "GREEN_CHECK_FAILED", message: "npm run check failed" };
const STEPS: StepRecord[] = [
  { at: "2026-12-07T08:00:00.000Z", level: "L1", target: T, step: "started" },
  { at: "2026-12-07T08:10:00.000Z", level: "L1", target: T, step: "red" },
  { at: "2026-12-07T10:00:00.000Z", level: "L1", target: T, step: "defect", kind: "stuck", problems: [PROBLEM] },
];

function input(cause: string) {
  return { steps: STEPS, overrides: [], target: T, reason: REASON, by: "Ada", level: "L1", at: AT, cause };
}

describe("REQ-049/S-5 retry of a story whose text changed since its red", () => {
  it("REQ-049/S-5/AC-1 cause spec with a changed body is refused RETRY_RED_KEPT, unless keepRed", () => {
    const refused = planRetry({ ...input("spec"), bodyChangedSinceRed: true });
    expect(refused.ok).toBe(false);
    expect("override" in refused || "gate" in refused).toBe(false);
    const problems = (refused as unknown as { problems: readonly { code: string; message: string }[] }).problems;
    expect(problems.map((item) => item.code)).toEqual(["RETRY_RED_KEPT"]);
    const message = problems[0]?.message ?? "";
    expect(message).toContain("fx story restart REQ-010/S-1");
    expect(message).toContain("--cause spec");
    expect(message).toContain("--keep-red");

    const kept = planRetry({ ...input("spec"), bodyChangedSinceRed: true, keepRed: true });
    expect(kept.ok).toBe(true);
    expect(kept).toEqual(planRetry({ ...input("spec"), bodyChangedSinceRed: false }));
    expect(planRetry({ ...input("code"), bodyChangedSinceRed: true }).ok).toBe(true);
    expect(planRetry({ ...input("spec"), bodyChangedSinceRed: false }).ok).toBe(true);
    expect(planRetry(input("spec")).ok).toBe(true);
  });
});

describe("REQ-049/S-5 story body fingerprint", () => {
  const TEXT = "---\nid: S-1\npredicted_files:\n  - a.ts\n---\n## Behaviour\nDoes it.\n";
  const recorded = (): string => {
    const fingerprint: unknown = storyBodyFingerprint(TEXT);
    return fingerprint as string;
  };

  it("REQ-049/S-5/AC-2 a front-matter change or a whitespace change is not a body change", () => {
    const frontMatter = TEXT.replace("  - a.ts", "  - a.ts\n  - b.ts");
    expect(storyBodyChanged(recorded(), frontMatter)).toBe(false);
    const whitespace = TEXT.replace("## Behaviour", "## Behaviour ").replaceAll("\n", "\r\n");
    expect(storyBodyChanged(recorded(), whitespace)).toBe(false);
  });

  it("REQ-049/S-5/AC-2 a changed body line or no earlier text is a body change", () => {
    expect(storyBodyChanged(recorded(), TEXT.replace("Does it.", "Does it well."))).toBe(true);
    expect(storyBodyChanged(undefined, TEXT)).toBe(true);
  });
});
