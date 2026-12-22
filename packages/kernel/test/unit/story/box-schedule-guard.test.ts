import { describe, expect, it } from "vitest";
import { isGuarded } from "../../../src/story/schedule-guard.ts";

describe("isGuarded for box", () => {
  it("REQ-051/S-1/AC-6 lets status, shell, reach and accept-risk through and keeps up, upgrade and ci guarded", () => {
    const subs = ["status", "shell", "reach", "accept-risk", "up", "upgrade", "ci"];
    expect(subs.filter((sub) => isGuarded("box", [sub]))).toEqual(["up", "upgrade", "ci"]);
  });
});
