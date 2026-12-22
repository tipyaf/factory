import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = new URL("../../../../../", import.meta.url);
const COMMAND = "node packages/kernel/src/cli/main.ts status check";

interface Step {
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
}

interface Workflow {
  readonly on: string | readonly string[] | Readonly<Record<string, unknown>>;
  readonly permissions?: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<Record<string, { readonly steps: readonly Step[] } | undefined>>;
}

function workflow(): Workflow {
  return parse(readFileSync(new URL(".github/workflows/exit-check.yml", root), "utf8")) as Workflow;
}

function triggers(on: Workflow["on"]): string[] {
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return [...(on as readonly string[])];
  return Object.keys(on);
}

describe("REQ-044/S-5 the exit check workflow", () => {
  it("REQ-044/S-5/AC-4 runs on push to main, weekly and on demand, never on pull_request (amended 2026-12-22)", () => {
    const { on } = workflow();
    expect(triggers(on)).toEqual(["push", "schedule", "workflow_dispatch"]);
    expect((on as Readonly<Record<string, { branches?: unknown }>>)["push"]?.branches).toEqual(["main"]);
  });

  it("REQ-044/S-5/AC-4 reads contents only, checks out the full history and runs fx status check", () => {
    const parsed = workflow();
    const steps = Object.values(parsed.jobs).flatMap((job) => job?.steps ?? []);
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@") === true);

    expect(parsed.permissions?.["contents"]).toBe("read");
    expect(checkout?.with?.["fetch-depth"]).toBe(0);
    expect(steps.some((step) => step.run?.includes(COMMAND) === true)).toBe(true);
  });
});
