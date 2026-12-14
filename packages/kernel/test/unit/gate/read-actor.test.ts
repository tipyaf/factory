import { describe, expect, it } from "vitest";
import { readActor } from "../../../src/gate/override.ts";

describe("REQ-025/S-4 reading FX_ACTOR", () => {
  it("REQ-025/S-4/AC-1 user and orchestrator name the actor, nothing names none", () => {
    expect(readActor("user")).toEqual({ actor: "user" });
    expect(readActor("orchestrator")).toEqual({ actor: "orchestrator" });
    expect(readActor("")).toEqual({});
    expect(readActor(undefined)).toEqual({});
  });

  it("REQ-025/S-4/AC-1 any other value is the problem ACTOR_INVALID", () => {
    const result: unknown = readActor("Ada");
    expect(result).toMatchObject({ problem: { code: "ACTOR_INVALID", message: "FX_ACTOR must be user or orchestrator" } });
    expect(result).not.toHaveProperty("actor");
  });
});
