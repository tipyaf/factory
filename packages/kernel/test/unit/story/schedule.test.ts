import { describe, expect, it } from "vitest";
import {
  gateFact,
  SCHEDULE_STAGES,
  standing,
  type Facts,
  type GateFact,
} from "../../../src/story/schedule.ts";
import type { ScreenDecision } from "../../../src/story/bug-design.ts";

const REQ = "REQ-010";
const REQUEST_MD = ".factory/requests/REQ-010/request.md";
const DOMAIN_MD = ".factory/requests/REQ-010/dossier/domain.md";
const ANSWERS_MD = ".factory/requests/REQ-010/dossier/answers.md";
const BREAKDOWN_MD = ".factory/requests/REQ-010/breakdown.md";

const ORDER = ["design", "breakdown", "architecture", "specs", "build", "acceptance", "pr"];

const none: GateFact = { state: "none", changed: [] };
const passing: GateFact = { state: "passing", changed: [] };
const failed: GateFact = { state: "failed", changed: [] };

function stale(changed: string[] = [REQUEST_MD]): GateFact {
  return { state: "stale", changed };
}

function storyStale(id: string): GateFact {
  return stale([`.factory/requests/REQ-010/stories/${id}.md`]);
}

interface Overrides {
  gates?: Partial<Facts["gates"]>;
  designValidated?: boolean;
  outputs?: Partial<Facts["outputs"]>;
  stories?: Facts["stories"];
  prOpened?: boolean;
}

function facts(o: Overrides = {}): Facts {
  return {
    gates: {
      design: none,
      breakdown: none,
      architecture: none,
      specs: none,
      acceptance: none,
      ...o.gates,
    },
    designValidated: o.designValidated ?? false,
    outputs: {
      dossier: false,
      breakdown: false,
      architecture: false,
      specsChecklist: false,
      ...o.outputs,
    },
    stories: o.stories ?? [],
    prOpened: o.prOpened ?? false,
  };
}

function story(id: string, gate: GateFact, landed = false): Facts["stories"][number] {
  return { id, gate, landed };
}

const twoPassing = (): Facts["stories"] => [story("S-1", passing), story("S-2", passing)];

/** The facts of a request whose stages before `specs` are `done`. */
function beforeSpecsDone(o: Overrides = {}): Facts {
  return facts({
    ...o,
    gates: { design: passing, breakdown: passing, architecture: passing, ...o.gates },
    designValidated: true,
    outputs: { dossier: true, breakdown: true, architecture: true, ...o.outputs },
  });
}

/** The facts of a request whose stages before `build` are `done`. */
function beforeBuildDone(o: Overrides = {}): Facts {
  return beforeSpecsDone({
    ...o,
    gates: { specs: passing, ...o.gates },
    outputs: { specsChecklist: true, ...o.outputs },
  });
}

function unit(stage: string, argv: string[], exclusive: boolean) {
  return { request: REQ, stage, argv, exclusive };
}

describe("REQ-033/S-2 the standing of a request", () => {
  it("REQ-033/S-2/AC-1 a request with only request.md waits for the design session", () => {
    const result = standing(REQ, facts());
    expect(result).toStrictEqual({
      request: REQ,
      states: {
        design: "open",
        breakdown: "open",
        architecture: "open",
        specs: "open",
        build: "open",
        acceptance: "open",
        pr: "open",
      },
      reasons: {},
      current: "design",
      unit: null,
      wait: { kind: "human", what: "design session" },
    });
    expect(Object.keys(result.states)).toEqual(ORDER);
    expect([...SCHEDULE_STAGES]).toEqual(ORDER);
  });

  it("REQ-033/S-2/AC-1 a passing design gate not validated waits for the design validation", () => {
    const result = standing(
      REQ,
      facts({ gates: { design: passing }, outputs: { dossier: true } }),
    );
    expect(result.states.design).toBe("open");
    expect(result.current).toBe("design");
    expect(result.unit).toBeNull();
    expect(result.wait).toStrictEqual({ kind: "human", what: "design validation" });
  });

  it("REQ-033/S-2/AC-1 a validated design with no breakdown runs spec breakdown", () => {
    const result = standing(
      REQ,
      facts({ gates: { design: passing }, designValidated: true, outputs: { dossier: true } }),
    );
    expect(result.states.design).toBe("done");
    expect(result.current).toBe("breakdown");
    expect(result.unit).toStrictEqual(unit("breakdown", ["spec", "breakdown", REQ, "--ask"], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-1 a request with passing stories and no checklist enters at build", () => {
    const result = standing(REQ, facts({ stories: twoPassing() }));
    expect(result.states).toStrictEqual({
      design: "skipped",
      breakdown: "skipped",
      architecture: "skipped",
      specs: "skipped",
      build: "open",
      acceptance: "open",
      pr: "open",
    });
    expect(result.reasons).toStrictEqual({
      design: "later stages have evidence",
      breakdown: "later stages have evidence",
      architecture: "later stages have evidence",
      specs: "no request checklist",
    });
    expect(result.current).toBe("build");
    expect(result.unit).toStrictEqual(unit("build", ["request", "run", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-1 a request with passing stories and a checklist enters at specs", () => {
    const result = standing(
      REQ,
      facts({ stories: twoPassing(), outputs: { specsChecklist: true } }),
    );
    expect(result.states.design).toBe("skipped");
    expect(result.states.breakdown).toBe("skipped");
    expect(result.states.architecture).toBe("skipped");
    expect(result.states.specs).toBe("open");
    expect(result.reasons).toStrictEqual({
      design: "later stages have evidence",
      breakdown: "later stages have evidence",
      architecture: "later stages have evidence",
    });
    expect(result.current).toBe("specs");
    expect(result.unit).toStrictEqual(unit("specs", ["gate", "specs", REQ], false));
    expect(result.wait).toBeNull();
  });
});

describe("REQ-033/S-2 stages made stale by fx spec write alone", () => {
  const specWritten = (o: Overrides = {}): Facts =>
    facts({
      gates: { design: stale(), breakdown: stale(), architecture: stale(), ...o.gates },
      outputs: { dossier: true, breakdown: true, architecture: true, specsChecklist: true },
      stories: o.stories ?? twoPassing(),
    });

  it("REQ-033/S-2/AC-2 skips the three stages a later passing gate has moved past", () => {
    const result = standing(REQ, specWritten());
    expect(result.states.design).toBe("skipped");
    expect(result.states.breakdown).toBe("skipped");
    expect(result.states.architecture).toBe("skipped");
    expect(result.reasons).toStrictEqual({
      design: "later stages have evidence",
      breakdown: "later stages have evidence",
      architecture: "later stages have evidence",
    });
    expect(result.current).toBe("specs");
    expect(result.unit).toStrictEqual(unit("specs", ["gate", "specs", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-2 never ignores a failed design gate", () => {
    const result = standing(REQ, specWritten({ gates: { design: failed } }));
    expect(result.states.design).toBe("failed");
    expect(result.reasons).not.toHaveProperty("design");
    expect(result.current).toBe("design");
    expect(result.unit).toBeNull();
    expect(result.wait).toStrictEqual({ kind: "failed", stage: "design", target: REQ });
  });

  it("REQ-033/S-2/AC-2 does not skip when no later stage has a passing gate", () => {
    const result = standing(
      REQ,
      specWritten({ stories: [story("S-1", storyStale("S-1")), story("S-2", none)] }),
    );
    expect(result.states.design).toBe("stale");
    expect(result.states.breakdown).toBe("stale");
    expect(result.states.architecture).toBe("stale");
    expect(result.reasons).toStrictEqual({});
    expect(result.current).toBe("design");
    expect(result.unit).toStrictEqual(unit("design", ["gate", "design", REQ], false));
    expect(result.wait).toBeNull();
  });
});

describe("REQ-033/S-2 the specs stage and its stories", () => {
  it("REQ-033/S-2/AC-3 no story runs spec write", () => {
    const result = standing(REQ, beforeSpecsDone());
    expect(result.states.specs).toBe("open");
    expect(result.current).toBe("specs");
    expect(result.unit).toStrictEqual(unit("specs", ["spec", "write", REQ, "--ask"], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-3 gates the lowest-numbered story whose gate is stale or none", () => {
    const result = standing(
      REQ,
      beforeSpecsDone({
        stories: [story("S-1", passing), story("S-2", storyStale("S-2")), story("S-3", none)],
      }),
    );
    expect(result.states.specs).toBe("stale");
    expect(result.current).toBe("specs");
    expect(result.unit).toStrictEqual(unit("specs", ["gate", "specs", "REQ-010/S-2"], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-3 compares story numbers as numbers, not text or list order", () => {
    const result = standing(
      REQ,
      beforeSpecsDone({
        stories: [story("S-10", none), story("S-9", storyStale("S-9")), story("S-1", passing)],
      }),
    );
    expect(result.unit).toStrictEqual(unit("specs", ["gate", "specs", "REQ-010/S-9"], false));
  });

  it("REQ-033/S-2/AC-3 a failed story beats a stale one and waits", () => {
    const result = standing(
      REQ,
      beforeSpecsDone({ stories: [story("S-1", failed), story("S-2", storyStale("S-2"))] }),
    );
    expect(result.states.specs).toBe("failed");
    expect(result.current).toBe("specs");
    expect(result.unit).toBeNull();
    expect(result.wait).toStrictEqual({ kind: "failed", stage: "specs", target: "REQ-010/S-1" });
  });

  it("REQ-033/S-2/AC-3 a story ID outside S-[1-9]\\d* neither runs the request gate nor changes the lowest story", () => {
    for (const specs of [none, passing]) {
      const result = standing(
        REQ,
        beforeSpecsDone({
          gates: { specs },
          outputs: { specsChecklist: true },
          stories: [story("S-1", passing), story("S-01", none)],
        }),
      );
      expect(result.unit?.argv).not.toStrictEqual(["gate", "specs", REQ]);
      expect(result.unit?.argv ?? []).not.toContain("REQ-010/S-01");
    }
    const sorted = standing(
      REQ,
      beforeSpecsDone({
        stories: [story("S-3", none), story("notes", none), story("S-2", storyStale("S-2"))],
      }),
    );
    expect(sorted.unit).toStrictEqual(unit("specs", ["gate", "specs", "REQ-010/S-2"], false));
  });

  it("REQ-033/S-2/AC-3 compares story numbers above 2^53 exactly", () => {
    const result = standing(
      REQ,
      beforeSpecsDone({
        stories: [story("S-9007199254740993", none), story("S-9007199254740992", none)],
      }),
    );
    expect(result.unit).toStrictEqual(
      unit("specs", ["gate", "specs", "REQ-010/S-9007199254740992"], false),
    );
  });
});

describe("REQ-033/S-2 the request's own specs gate", () => {
  const allPassing = (specs: GateFact, specsChecklist = true): Facts =>
    beforeSpecsDone({ gates: { specs }, outputs: { specsChecklist }, stories: twoPassing() });

  it("REQ-033/S-2/AC-4 a failed request gate waits", () => {
    const result = standing(REQ, allPassing(failed));
    expect(result.states.specs).toBe("failed");
    expect(result.current).toBe("specs");
    expect(result.unit).toBeNull();
    expect(result.wait).toStrictEqual({ kind: "failed", stage: "specs", target: REQ });
  });

  it("REQ-033/S-2/AC-4 a stale request gate is gated again", () => {
    const result = standing(REQ, allPassing(stale()));
    expect(result.states.specs).toBe("stale");
    expect(result.unit).toStrictEqual(unit("specs", ["gate", "specs", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-4 no request gate with the checklist is gated", () => {
    const result = standing(REQ, allPassing(none));
    expect(result.states.specs).toBe("open");
    expect(result.current).toBe("specs");
    expect(result.unit).toStrictEqual(unit("specs", ["gate", "specs", REQ], false));
  });

  it("REQ-033/S-2/AC-4 a passing request gate makes specs done", () => {
    const result = standing(REQ, allPassing(passing));
    expect(result.states.specs).toBe("done");
    expect(result.current).toBe("build");
  });

  it("REQ-033/S-2/AC-4 no request gate and no checklist skips specs", () => {
    const result = standing(REQ, allPassing(none, false));
    expect(result.states.specs).toBe("skipped");
    expect(result.reasons).toStrictEqual({ specs: "no request checklist" });
    expect(result.current).toBe("build");
    expect(result.unit).toStrictEqual(unit("build", ["request", "run", REQ], false));
  });
});

describe("REQ-033/S-2 the build, the acceptance and the pull request", () => {
  const landed = (): Facts["stories"] => [story("S-1", passing, true), story("S-2", passing, true)];

  it("REQ-033/S-2/AC-5 a story not landed runs the build", () => {
    const result = standing(
      REQ,
      beforeBuildDone({ stories: [story("S-1", passing, true), story("S-2", passing, false)] }),
    );
    expect(result.states.specs).toBe("done");
    expect(result.states.build).toBe("open");
    expect(result.current).toBe("build");
    expect(result.unit).toStrictEqual(unit("build", ["request", "run", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-5 every story landed and no acceptance gate runs the acceptance", () => {
    const result = standing(REQ, beforeBuildDone({ stories: landed() }));
    expect(result.states.build).toBe("done");
    expect(result.states.acceptance).toBe("open");
    expect(result.current).toBe("acceptance");
    expect(result.unit).toStrictEqual(unit("acceptance", ["request", "accept", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-5 a stale acceptance gate runs the acceptance again", () => {
    const result = standing(
      REQ,
      beforeBuildDone({ gates: { acceptance: stale() }, stories: landed() }),
    );
    expect(result.states.acceptance).toBe("stale");
    expect(result.current).toBe("acceptance");
    expect(result.unit).toStrictEqual(unit("acceptance", ["request", "accept", REQ], false));
  });

  it("REQ-033/S-2/AC-5 a failed acceptance gate waits", () => {
    const result = standing(
      REQ,
      beforeBuildDone({ gates: { acceptance: failed }, stories: landed() }),
    );
    expect(result.states.acceptance).toBe("failed");
    expect(result.current).toBe("acceptance");
    expect(result.unit).toBeNull();
    expect(result.wait).toStrictEqual({ kind: "failed", stage: "acceptance", target: REQ });
  });

  it("REQ-033/S-2/AC-5 a passing acceptance runs the pull request", () => {
    const result = standing(
      REQ,
      beforeBuildDone({ gates: { acceptance: passing }, stories: landed() }),
    );
    expect(result.states.acceptance).toBe("done");
    expect(result.current).toBe("pr");
    expect(result.unit).toStrictEqual(unit("pr", ["request", "pr", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-5 an opened pull request waits for the merge", () => {
    const result = standing(
      REQ,
      beforeBuildDone({ gates: { acceptance: passing }, stories: landed(), prOpened: true }),
    );
    expect(result).toStrictEqual({
      request: REQ,
      states: {
        design: "done",
        breakdown: "done",
        architecture: "done",
        specs: "done",
        build: "done",
        acceptance: "done",
        pr: "done",
      },
      reasons: {},
      current: null,
      unit: null,
      wait: { kind: "merge" },
    });
  });
});

describe("REQ-083/S-3 the stages that run beside others", () => {
  it("REQ-083/S-3/AC-1 the unit of design, breakdown, architecture, specs and pr is not exclusive", () => {
    const landed = [story("S-1", passing, true)];
    const next: Readonly<Record<string, Facts>> = {
      design: facts({ outputs: { dossier: true } }),
      breakdown: facts({ gates: { design: passing }, designValidated: true, outputs: { dossier: true } }),
      architecture: facts({ gates: { design: passing, breakdown: passing }, designValidated: true, outputs: { dossier: true, breakdown: true } }),
      specs: beforeSpecsDone(),
      pr: beforeBuildDone({ gates: { acceptance: passing }, stories: landed }),
    };
    const units = Object.values(next).map((item) => standing(REQ, item).unit);
    expect(units.map((item) => [item?.stage, item?.exclusive])).toEqual(Object.keys(next).map((stage) => [stage, false]));
  });
});

describe("REQ-033/S-2 gate facts", () => {
  it("REQ-033/S-2/AC-6 no record is none", () => {
    expect(gateFact({ result: undefined, passing: false, changed: [] })).toStrictEqual({
      state: "none",
      changed: [],
    });
  });

  it("REQ-033/S-2/AC-6 a pass that gateStatus returns is passing", () => {
    expect(gateFact({ result: "pass", passing: true, changed: [] })).toStrictEqual({
      state: "passing",
      changed: [],
    });
  });

  it("REQ-033/S-2/AC-6 a pass that gateStatus does not return is stale, its paths sorted once", () => {
    const fact = gateFact({
      result: "pass",
      passing: false,
      changed: [REQUEST_MD, DOMAIN_MD, REQUEST_MD],
    });
    expect(fact.state).toBe("stale");
    expect(fact.changed).toStrictEqual([DOMAIN_MD, REQUEST_MD]);
  });

  it("REQ-033/S-2/AC-6 a fail with nothing changed is failed", () => {
    expect(gateFact({ result: "fail", passing: false, changed: [] })).toStrictEqual({
      state: "failed",
      changed: [],
    });
  });

  it("REQ-033/S-2/AC-6 a fail whose upstream changed is stale", () => {
    const fact = gateFact({ result: "fail", passing: false, changed: [REQUEST_MD] });
    expect(fact.state).toBe("stale");
    expect(fact.changed).toStrictEqual([REQUEST_MD]);
  });
});

describe("REQ-033/S-2 only a change of request.md alone is ignored", () => {
  const laterPassing = (design: GateFact): Facts =>
    facts({
      gates: { design, breakdown: passing },
      designValidated: true,
      outputs: { dossier: true, breakdown: true, specsChecklist: true },
      stories: twoPassing(),
    });

  it("REQ-033/S-2/AC-7 an edited dossier file is gated again, not skipped", () => {
    const result = standing(REQ, laterPassing(stale([DOMAIN_MD])));
    expect(result.states.design).toBe("stale");
    expect(result.reasons).not.toHaveProperty("design");
    expect(result.current).toBe("design");
    expect(result.unit).toStrictEqual(unit("design", ["gate", "design", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-7 request.md with an added answers.md is gated again, not skipped", () => {
    const result = standing(REQ, laterPassing(stale([REQUEST_MD, ANSWERS_MD])));
    expect(result.states.design).toBe("stale");
    expect(result.reasons).not.toHaveProperty("design");
    expect(result.current).toBe("design");
    expect(result.unit).toStrictEqual(unit("design", ["gate", "design", REQ], false));
    expect(result.wait).toBeNull();
  });

  it("REQ-033/S-2/AC-7 no design gate with the dossier present is gated, not skipped", () => {
    const result = standing(REQ, laterPassing(none));
    expect(result.states.design).toBe("open");
    expect(result.reasons).not.toHaveProperty("design");
    expect(result.current).toBe("design");
    expect(result.unit).toStrictEqual(unit("design", ["gate", "design", REQ], false));
  });

  it("REQ-033/S-2/AC-7 an edited breakdown.md is gated again by architecture, not skipped", () => {
    const result = standing(
      REQ,
      facts({
        gates: {
          design: passing,
          breakdown: passing,
          architecture: stale([BREAKDOWN_MD]),
          specs: passing,
        },
        designValidated: true,
        outputs: { dossier: true, breakdown: true, architecture: true, specsChecklist: true },
        stories: twoPassing(),
      }),
    );
    expect(result.states.design).toBe("done");
    expect(result.states.architecture).toBe("stale");
    expect(result.reasons).not.toHaveProperty("architecture");
    expect(result.current).toBe("architecture");
    expect(result.unit).toStrictEqual(unit("architecture", ["gate", "architecture", REQ], false));
  });
});

/** The facts of a bug with no dossier: `screen` is the decision of `screenDecision`, absent for any other request. */
function bugFacts(screen: ScreenDecision, o: Overrides = {}): Facts & { readonly screen: ScreenDecision } {
  return { ...facts(o), screen };
}

describe("REQ-066/S-3 the design stage of a bug", () => {
  const reason = "the request declares that no screen changes";
  const skip: ScreenDecision = { decision: "skip", source: "request", reason };
  const design: ScreenDecision = { decision: "design", source: "request" };
  const ask: ScreenDecision = { decision: "ask" };

  it("REQ-066/S-3/AC-4 design is skipped, waits for the screen answer or waits for the design session, as the decision says", () => {
    const skipped = standing(REQ, bugFacts(skip));
    expect(skipped.states.design).toBe("skipped");
    expect(skipped.reasons).toStrictEqual({ design: reason });
    expect(skipped.current).toBe("breakdown");
    expect(skipped.unit).toStrictEqual(unit("breakdown", ["spec", "breakdown", REQ, "--ask"], false));

    for (const [screen, what] of [[ask, "screen answer"], [design, "design session"]] as const) {
      const result = standing(REQ, bugFacts(screen));
      expect(result.states.design, what).toBe("open");
      expect(result.reasons, what).toStrictEqual({});
      expect(result.current, what).toBe("design");
      expect(result.unit, what).toBeNull();
      expect(result.wait, what).toEqual({ kind: "human", what });
    }

    for (const screen of [skip, design, ask]) {
      const landed = standing(REQ, bugFacts(screen, { stories: [story("S-1", passing, true)] }));
      expect(landed.states.design, screen.decision).toBe("skipped");
      expect(landed.reasons.design, screen.decision).toBe("later stages have evidence");
    }
  });

  it("REQ-066/S-3/AC-4 a breakdown with no passing gate is not later evidence, and one that passed is", () => {
    const outputs = { breakdown: true };
    for (const breakdown of [none, failed, stale()]) {
      const asked = standing(REQ, bugFacts(ask, { outputs, gates: { breakdown } }));
      expect(asked.current, breakdown.state).toBe("design");
      expect(asked.unit, breakdown.state).toBeNull();
      expect(asked.wait, breakdown.state).toEqual({ kind: "human", what: "screen answer" });
    }
    expect(standing(REQ, bugFacts(design, { outputs })).wait).toEqual({ kind: "human", what: "design session" });
    expect(standing(REQ, bugFacts(skip, { outputs })).reasons.design).toBe(reason);

    const gated = standing(REQ, bugFacts(ask, { outputs, gates: { breakdown: passing } }));
    expect(gated.states.design).toBe("skipped");
    expect(gated.reasons.design).toBe("later stages have evidence");
  });

  it("REQ-066/S-3/AC-4 an architecture.md with no passing gate is not later evidence, and one that passed is", () => {
    for (const outputs of [{ architecture: true }, { breakdown: true, architecture: true }]) {
      for (const [screen, what] of [[ask, "screen answer"], [design, "design session"]] as const) {
        const result = standing(REQ, bugFacts(screen, { outputs }));
        expect(result.states.design, what).toBe("open");
        expect(result.current, what).toBe("design");
        expect(result.unit, what).toBeNull();
        expect(result.wait, what).toEqual({ kind: "human", what });
      }
      expect(standing(REQ, bugFacts(skip, { outputs })).reasons.design).toBe(reason);
    }

    const gated = standing(REQ, bugFacts(ask, { outputs: { breakdown: true, architecture: true }, gates: { architecture: passing } }));
    expect(gated.states.design).toBe("skipped");
    expect(gated.reasons.design).toBe("later stages have evidence");
  });
});
