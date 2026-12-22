import { describe, expect, it } from "vitest";
import { defaultRegistry } from "../../../src/cli/commands.ts";
import type { LeaseView } from "../../../src/loop/schedule-lock.ts";
import { commandText, guardVerdict, isGuarded } from "../../../src/story/schedule-guard.ts";
import { requiredTools } from "../../../src/story/toolchain.ts";

const GUARDED_LINES = [
  "spec breakdown",
  "spec architect",
  "spec write",
  "spec amend",
  "request run",
  "request check",
  "request accept",
  "request fix",
  "request pr",
  "story start",
  "story run",
  "story retry",
  "state sync",
  "design REQ-010",
  "gate specs REQ-010/S-1",
  "plan render",
  "context tune",
  "spec frobnicate",
];

const UNGUARDED_LINES = [
  "spec check",
  "story status",
  "design validate REQ-010",
  "gate status REQ-010/S-1",
  "gate override specs REQ-010/S-1",
  "inbox",
  "schedule status",
  "status check",
  "plan check",
  "context report",
];

const STARTED_AT = "2026-12-19T10:00:00.000Z";
const LIVE: LeaseView = { kind: "live", token: "T", pid: 4242, startedAt: STARTED_AT };
const UNSAFE_PROBLEMS = [{ code: "SCHEDULE_LOCK_UNSAFE", path: ".fx/scheduler/lease.json", message: "the lease is a link" }];
const UNSAFE: LeaseView = { kind: "unsafe", problems: UNSAFE_PROBLEMS };
const TOKENS: readonly (string | undefined)[] = ["T", "other", undefined];

function guarded(line: string): boolean {
  const [name = "", ...args] = line.split(" ");
  return isGuarded(name, args);
}

function codes(problems: readonly { readonly code: string }[]): string[] {
  return problems.map((problem) => problem.code);
}

describe("isGuarded", () => {
  it("REQ-033/S-6/AC-1 guards the eighteen writing lines, a subcommand that does not exist included", () => {
    expect(GUARDED_LINES).toHaveLength(18);
    expect(GUARDED_LINES.filter((line) => !guarded(line))).toEqual([]);
  });

  it("REQ-033/S-6/AC-1 leaves the ten lines of the table unguarded", () => {
    expect(UNGUARDED_LINES).toHaveLength(10);
    expect(UNGUARDED_LINES.filter((line) => guarded(line))).toEqual([]);
  });

  it("REQ-033/S-6/AC-1 of the registry's names only the whole commands of the table are unguarded as bare lines", () => {
    const names = defaultRegistry()
      .list()
      .map((command) => command.name);
    expect(names).toEqual(expect.arrayContaining(["plan", "context", "story", "gate"]));
    const unguarded = names.filter((name) => !isGuarded(name, []));
    expect([...unguarded].sort()).toEqual(["check", "inbox", "level", "question", "red-check", "runs", "schedule", "status"]);
    expect(isGuarded("plan", [])).toBe(true);
    expect(isGuarded("context", [])).toBe(true);
  });
});

describe("REQ-050/S-1 fx red-check", () => {
  it("REQ-050/S-1/AC-4 is not guarded and needs only node", () => {
    expect(isGuarded("red-check", ["REQ-010/S-1"])).toBe(false);
    expect(isGuarded("red-check", ["REQ-010/S-1", "--root", "/r", "--stop-hook"])).toBe(false);
    expect(requiredTools(["red-check", "REQ-010/S-1"])).toEqual(["node"]);
    expect(requiredTools(["red-check", "REQ-010/S-1", "--root", "/r", "--stop-hook"])).toEqual(["node"]);
  });
});

describe("guardVerdict", () => {
  it("REQ-033/S-6/AC-1 none and stale allow with any token", () => {
    for (const view of [{ kind: "none" }, { kind: "stale" }] as const) {
      for (const token of TOKENS) expect(guardVerdict({ view, token }), `${view.kind} ${String(token)}`).toEqual([]);
    }
  });

  it("REQ-033/S-6/AC-1 live allows only its own token and otherwise names the pid and the start", () => {
    expect(guardVerdict({ view: LIVE, token: "T" })).toEqual([]);
    for (const token of ["other", undefined]) {
      const problems = guardVerdict({ view: LIVE, token });
      expect(codes(problems), String(token)).toEqual(["SCHEDULER_RUNNING"]);
      expect(problems[0]?.message).toBe(
        `a scheduler is running (pid 4242, since ${STARTED_AT}) and owns the main checkout: stop it with fx schedule stop, or run this through it`,
      );
    }
  });

  it("REQ-033/S-6/AC-1 unsafe answers its own problems whatever the token", () => {
    for (const token of TOKENS) {
      const problems = guardVerdict({ view: UNSAFE, token });
      expect(codes(problems), String(token)).toEqual(["SCHEDULE_LOCK_UNSAFE"]);
      expect(problems[0]?.message).toBe("the lease is a link");
    }
  });
});

describe("commandText", () => {
  it("REQ-033/S-6/AC-8 removes the C1 control characters, the 8-bit CSI included", () => {
    const text = commandText("story", ["start", "\u009b2J\u0085REQ-010/S-1"]);
    expect(text).toBe("story start 2JREQ-010/S-1");
    expect(/\p{Cc}/u.test(text)).toBe(false);
  });
});
