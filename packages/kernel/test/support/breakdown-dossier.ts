import { expect } from "vitest";
import { validateDesign } from "../../src/loop/design-validate.ts";
import { fx } from "./story-repo.ts";
import { output } from "./spec-write-repo.ts";

/** REQ-032/S-7: a planner repository whose REQ-010 has the base dossier, gated by `fx gate design` and validated by a person. */

export const NOT_VALIDATED = "the dossier of REQ-010 is not validated; run fx design validate REQ-010";
export const NOT_GATED = "the dossier of REQ-010 has no valid passing design gate; run fx gate design REQ-010";

/** Passes the design gate of REQ-010 in `root`. */
export async function gateDesign(root: string): Promise<void> {
  const result = await fx(["gate", "design", "REQ-010"], root);
  expect(result.code, output(result)).toBe(0);
}

/** Validates the gated dossier of REQ-010 as a person at a terminal who types `validate`. */
export async function validate(root: string): Promise<void> {
  const said: string[] = [];
  const result = await validateDesign({
    root,
    request: "REQ-010",
    interactive: true,
    agentRun: false,
    now: "2026-12-19T10:00:00.000Z",
    say: (line: string) => {
      said.push(line);
    },
    confirm: () => Promise.resolve("validate"),
  });
  expect(result.problems, said.join("\n")).toEqual([]);
}
