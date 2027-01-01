import { waitingMessage } from "@factory/kernel/src/story/machine-turn.ts";
import { turnWaitLine } from "@factory/kernel/src/story/schedule-lines.ts";
import { describe, expect, it } from "vitest";
import { nextAction, turnWaitLines } from "../../../src/rules/service.ts";

type Facts = Parameters<typeof nextAction>[0];

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** The end of the last run of the scheduler. */
const END = Date.UTC(2026, 11, 23, 10);

interface Change {
  readonly now?: number;
  readonly scheduler?: Partial<Facts["scheduler"]>;
  readonly copy?: Partial<Facts["copy"]>;
  readonly code?: Facts["code"];
}

/** A second after a run that ended `idle`: nothing changed and nothing runs. */
function facts({ now = END + SECOND, scheduler = {}, copy = {}, code = "same" }: Change = {}): Facts {
  return {
    now,
    scheduler: { running: false, endedAt: END, outcome: "idle", pausedUntil: null, refusals: 0, changed: false, ...scheduler },
    copy: { running: false, startedAt: END - HOUR, changed: false, ...copy },
    code,
  };
}

const FIRST = { endedAt: null, outcome: null };

describe("REQ-074/S-7 nextAction", () => {
  it("REQ-074/S-7/AC-1 gives the start, the import, the new code or the install that is due", () => {
    const cases: readonly (readonly [string, Change, string])[] = [
      ["the start of the service", { scheduler: FIRST }, "schedule"],
      ["a changed file", { scheduler: { changed: true } }, "schedule"],
      ["the end of a pause", { now: END + 2 * MINUTE, scheduler: { pausedUntil: END + 2 * MINUTE } }, "schedule"],
      // The computer slept between the end of the pause and the time the end of the run was seen.
      ["a pause that was over when the end of the run was seen", { now: END, scheduler: { pausedUntil: END - SECOND } }, "schedule"],
      ["the outcome updated", { now: END, scheduler: { outcome: "updated" } }, "schedule"],
      ["5 minutes after the last end", { now: END + 5 * MINUTE }, "schedule"],
      ["a changed file after a refusal", { scheduler: { outcome: "refused", refusals: 5, changed: true } }, "schedule"],
      ["a gap of 8 hours", { now: END + 8 * HOUR }, "schedule"],
      ["a gap of 8 hours after refusals", { now: END + 8 * HOUR, scheduler: { outcome: "refused", refusals: 9 } }, "schedule"],
      ["a gap of 8 hours in a pause", { now: END + 8 * HOUR, scheduler: { pausedUntil: END + HOUR } }, "schedule"],
      ["the first import", { copy: { startedAt: null, changed: true } }, "import"],
      ["a change a minute after the last import", { now: END + MINUTE, copy: { startedAt: END, changed: true } }, "import"],
      ["an import while the scheduler runs", { scheduler: { running: true }, copy: { changed: true } }, "import"],
      ["an import after a gap of 8 hours", { now: END + 8 * HOUR, scheduler: { running: true }, copy: { startedAt: END, changed: true } }, "import"],
      ["the new code", { code: "changed" }, "restart"],
      ["the new code after the outcome updated", { scheduler: { outcome: "updated" }, code: "changed" }, "restart"],
      ["the changed lockfile", { code: "lockfile" }, "install"],
    ];
    expect(cases.map(([name, change]) => [name, nextAction(facts(change)).kind])).toEqual(cases.map(([name, , kind]) => [name, kind]));
  });

  // "Within the minute" without the wall clock (ADR-0076): the service asks this function at each look, with its own time.
  it("REQ-074/S-7/AC-3 a change of the records is copied at most a minute after the last import, also while the scheduler runs", () => {
    for (const running of [false, true]) {
      const change = { scheduler: { running }, copy: { startedAt: END, changed: true } };
      for (const now of [END, END + SECOND, END + MINUTE - 1]) {
        const action = nextAction(facts({ ...change, now }));
        expect(action.kind).toBe("wait");
        expect(action.kind === "wait" ? action.until : undefined).toBeLessThanOrEqual(END + MINUTE);
      }
      expect(nextAction(facts({ ...change, now: END + MINUTE })).kind).toBe("import");
    }
  });

  it("REQ-074/S-7/AC-1 gives the time to wait for, up to the millisecond before what is due", () => {
    const refused = [1, 2, 5, 15, 15].map((minutes, index): readonly [string, Change, number, string] => [
      `refusal ${String(index + 1)}`,
      { scheduler: { outcome: "refused", refusals: index + 1 } },
      END + minutes * MINUTE,
      "schedule",
    ]);
    const cases: readonly (readonly [string, Change, number, string])[] = [
      ["idle", {}, END + 5 * MINUTE, "schedule"],
      ["a pause of 2 minutes", { scheduler: { pausedUntil: END + 2 * MINUTE } }, END + 2 * MINUTE, "schedule"],
      ["a pause of an hour", { scheduler: { pausedUntil: END + HOUR } }, END + 5 * MINUTE, "schedule"],
      ...refused,
      ...["max-starts", "lost", "unreadable"].map((outcome): readonly [string, Change, number, string] => [outcome, { scheduler: { outcome, refusals: 1 } }, END + MINUTE, "schedule"]),
      ["an import less than a minute after the last", { copy: { startedAt: END, changed: true } }, END + MINUTE, "import"],
      ["the same while the scheduler runs", { scheduler: { running: true }, copy: { startedAt: END, changed: true } }, END + MINUTE, "import"],
    ];
    for (const [name, change, until, kind] of cases) {
      expect(nextAction(facts(change)), name).toEqual({ kind: "wait", until });
      expect(nextAction(facts({ ...change, now: until - 1 })), name).toEqual({ kind: "wait", until });
      expect(nextAction(facts({ ...change, now: until })).kind, name).toBe(kind);
    }
    // Only the end of a run is waited for: there is no time to give.
    expect(nextAction(facts({ now: END + HOUR, scheduler: { running: true } }))).toEqual({ kind: "wait" });
  });

  it("REQ-074/S-7/AC-1 never starts a second scheduler or import, and never takes new code while anything runs", () => {
    const wrong: unknown[] = [];
    let seen = 0;
    for (const now of [END, END + MINUTE, END + 8 * HOUR])
      for (const outcome of [null, "idle", "updated", "refused", "max-starts", "lost", "unreadable", "stopped"])
        for (const pausedUntil of [null, END + MINUTE])
          for (const changed of [false, true])
            for (const [scheduling, copying] of [[true, false], [false, true], [true, true]] as const)
              for (const code of ["same", "changed", "lockfile"] as const) {
                const scheduler = { running: scheduling, endedAt: outcome === null ? null : END, outcome, pausedUntil, refusals: 1, changed };
                const given = facts({ now, scheduler, copy: { running: copying, startedAt: END - HOUR, changed }, code });
                const { kind } = nextAction(given);
                seen += 1;
                const refused = ["restart", "install", ...(scheduling ? ["schedule"] : []), ...(copying ? ["import"] : [])];
                if (refused.includes(kind)) wrong.push({ kind, given });
              }
    expect(seen).toBe(864);
    expect(wrong).toEqual([]);
  });
});

describe("REQ-086/S-1 the lines of the scheduler that the service prints", () => {
  const holder = { pid: 12, command: "fx request check REQ-010", checkout: "/tmp/a", time: "2027-01-01T10:00:00.000Z" };
  const lineOf = (message: string): string => turnWaitLine({ request: "REQ-901", stage: "acceptance" }, `${message}\n`) ?? "no line";

  it("REQ-086/S-1/AC-1 are the lines of the kernel for a known and an unknown holder", () => {
    const lines = [lineOf(waitingMessage(holder)), lineOf(waitingMessage(undefined))];
    expect(turnWaitLines(lines)).toEqual(lines);
  });

  it("REQ-086/S-1/AC-1 are no line of another form, and none with a character that is not printed", () => {
    const good = lineOf(waitingMessage(holder));
    const bad = ["", "started REQ-901 acceptance: fx request accept REQ-901", `x ${good}`, `${good} x`, good.replace("REQ-901", "REQ-x"), good.replace("/tmp/a", "/tmp/\u001b[2J"), good.replace("/tmp/a", "/tmp/\u202ea"), lineOf("waiting for the machine turn: free text")];
    expect(turnWaitLines(bad)).toEqual([]);
  });
});
