import { describe, expect, it } from "vitest";
import { declaredActor } from "../../../src/gate/override.ts";

describe("REQ-025/S-4 reading FX_ACTOR", () => {
  it("REQ-025/S-4/AC-1 user and orchestrator name the actor", () => {
    expect(declaredActor({ FX_ACTOR: "user" })).toEqual({ actor: "user" });
    expect(declaredActor({ FX_ACTOR: "orchestrator" })).toEqual({ actor: "orchestrator" });
  });

  it("REQ-025/S-4/AC-1 any other value is the problem ACTOR_INVALID", () => {
    const result: unknown = declaredActor({ FX_ACTOR: "Ada" });
    expect(result).toMatchObject({ problem: { code: "ACTOR_INVALID", message: "FX_ACTOR must be user or orchestrator" } });
    expect(result).not.toHaveProperty("actor");
  });
});

describe("REQ-056/S-3 the actor the environment declares", () => {
  it("REQ-056/S-3/AC-1 reads the actor from FX_ACTOR alone", () => {
    expect(declaredActor({ FX_ACTOR: "user", USER: "orchestrator" })).toEqual({ actor: "user" });
    expect(declaredActor({ FX_ACTOR: "orchestrator", USER: "user" })).toEqual({ actor: "orchestrator" });
  });

  it("REQ-056/S-3/AC-1 refuses an unset, an empty and an unknown actor", () => {
    const missing = {
      problem: {
        code: "ACTOR_MISSING",
        message: "no actor is declared: write FX_ACTOR=user or FX_ACTOR=orchestrator in front of the command, never in a shell profile",
        line: 1,
      },
    };
    expect(declaredActor({ USER: "user" })).toEqual(missing);
    expect(declaredActor({ FX_ACTOR: undefined })).toEqual(missing);
    expect(declaredActor({ FX_ACTOR: "" })).toEqual(missing);
    const invalid: unknown = declaredActor({ FX_ACTOR: "Ada" });
    expect(invalid).toMatchObject({ problem: { code: "ACTOR_INVALID", message: "FX_ACTOR must be user or orchestrator" } });
    expect(invalid).not.toHaveProperty("actor");
  });
});

describe("REQ-056/S-5 an agent run declares no actor", () => {
  it("REQ-056/S-5/AC-2 the agent run marker refuses any actor, whatever its value", () => {
    const refused = {
      problem: {
        code: "ACTOR_AGENT_RUN",
        message: "this command records a decision and cannot run inside an agent run (FX_AGENT_RUN is set)",
        line: 1,
      },
    };
    expect(declaredActor({ FX_AGENT_RUN: "1", FX_ACTOR: "user" })).toEqual(refused);
    expect(declaredActor({ FX_AGENT_RUN: "", FX_ACTOR: "orchestrator" })).toEqual(refused);
    expect(declaredActor({ FX_AGENT_RUN: "1" })).toEqual(refused);
  });
});
