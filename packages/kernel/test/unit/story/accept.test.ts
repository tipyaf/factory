import { describe, expect, it } from "vitest";
import { acceptNext } from "../../../src/story/accept.ts";

describe("REQ-027/S-6 the decision after each request check", () => {
  it("REQ-027/S-6/AC-1 a passing check accepts the request, after the first or the second check", () => {
    expect(acceptNext({ checks: 1, passed: true, fixable: false })).toBe("accepted");
    expect(acceptNext({ checks: 1, passed: true, fixable: true })).toBe("accepted");
    expect(acceptNext({ checks: 2, passed: true, fixable: false })).toBe("accepted");
  });

  it("REQ-027/S-6/AC-1 a first failed check with a round to run gives fix", () => {
    expect(acceptNext({ checks: 1, passed: false, fixable: true })).toBe("fix");
  });

  it("REQ-027/S-6/AC-1 a failure no round can fix, or a second failed check, stops", () => {
    expect(acceptNext({ checks: 1, passed: false, fixable: false })).toBe("stopped");
    expect(acceptNext({ checks: 2, passed: false, fixable: true })).toBe("stopped");
    expect(acceptNext({ checks: 2, passed: false, fixable: false })).toBe("stopped");
  });
});
