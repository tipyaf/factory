import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { liveState, parseLiveRun, runName, type LiveRun } from "../../../src/story/live-run.ts";

const NAME = "fx-0123456789ab-20261223t101112345z-89abcdef";
const OTHER_NAME = "fx-0123456789ab-20261223t101112345z-00000000";
const MAX_BYTES = 16 * 1024;

const RUN: LiveRun = {
  format: 1,
  name: NAME,
  target: "REQ-010/S-1",
  step: "zz-step",
  agent: "test-author",
  runner: "direct",
  started_at: "2026-12-23T10:11:12.345Z",
  time_limit_ms: 2_700_000,
  pid: 424_242,
  process_start: "Wed Dec 23 10:11:12 2026",
};

/** The text of a live file with some keys changed; a key set to `undefined` is left out. */
function text(change: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({ ...RUN, ...change });
}

describe("REQ-061/S-2 a live run judged from values", () => {
  it("REQ-061/S-2/AC-2 names a run by its checkout, its time and its random digits", () => {
    const checkout = "/home/u/factory";
    const prefix = createHash("sha256").update(checkout).digest("hex").slice(0, 12);
    expect(runName({ checkout, at: "2026-12-23T10:11:12.345Z", random: "89abcdef" })).toBe(`fx-${prefix}-20261223t101112345z-89abcdef`);
  });

  it("REQ-061/S-2/AC-2 accepts only a well-formed text, and no reason quotes it", () => {
    expect(parseLiveRun(text(), NAME)).toEqual({ ok: true, run: RUN });
    expect(parseLiveRun(text({ process_start: null }), NAME)).toEqual({ ok: true, run: { ...RUN, process_start: null } });
    expect(parseLiveRun(text().padEnd(MAX_BYTES), NAME)).toEqual({ ok: true, run: RUN });

    const refused: readonly string[] = [
      text({ zz_key: "zz-value" }),
      text({ target: undefined }),
      text({ process_start: undefined }),
      text({ pid: "424242" }),
      text({ name: OTHER_NAME }),
      text().padEnd(MAX_BYTES + 1),
      "zz-value is not JSON",
      "null",
      "[]",
    ];
    const quoted = ["zz", "REQ-010", "test-author", "424242", "2026", NAME, OTHER_NAME];
    for (const item of refused) {
      const label = item.trim();
      const parsed = parseLiveRun(item, NAME);
      expect(parsed.ok, label).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.reason, label).not.toBe("");
      for (const value of quoted) expect(parsed.reason, label).not.toContain(value);
    }
  });

  it("REQ-061/S-2/AC-2 is dead or alive only when the process facts prove it", () => {
    const cases: readonly (readonly [string | null, { readonly exists: boolean; readonly start: string | null }, string])[] = [
      ["a", { exists: false, start: null }, "dead"],
      [null, { exists: false, start: null }, "dead"],
      ["a", { exists: true, start: "b" }, "dead"],
      ["a", { exists: true, start: "a" }, "alive"],
      ["a", { exists: true, start: null }, "unknown"],
      [null, { exists: true, start: "a" }, "unknown"],
      [null, { exists: true, start: null }, "unknown"],
    ];
    for (const [start, fact, state] of cases) expect(liveState({ ...RUN, process_start: start }, fact), JSON.stringify([start, fact])).toBe(state);
  });
});
