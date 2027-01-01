import { createHash, scryptSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { gateState } from "../../../src/check/review-run.ts";
import { checkGateRecord, compareUpstream, fingerprintAll, fingerprintText, isGateValid, specFingerprint, upstreamSet } from "../../../src/gate/fingerprint.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { needFingerprint } from "../../../src/story/need.ts";
import { storyBodyFingerprint } from "../../../src/story/retry.ts";
import { databaseUrl } from "../../support/fake-secrets.ts";
import { memoryFs } from "../../support/memory-fs.ts";

// The slow hash of an allow entry, counted: a fingerprint needs none, whatever number of secrets a text holds.
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, scryptSync: vi.fn(real.scryptSync) };
});

const REQ = ".factory/requests/REQ-003";

describe("REQ-003/S-3 fingerprints and invalidation", () => {
  it("REQ-003/S-3/AC-1 line endings do not change the fingerprint", () => {
    const unix = fingerprintText("a\nb\n");
    expect(fingerprintText("a\r\nb\r\n")).toBe(unix);
    expect(unix).toBe(`sha256:${createHash("sha256").update("a\nb\n").digest("hex")}`);
    expect(fingerprintText("a\nb")).not.toBe(unix);
  });

  it("REQ-003/S-3/AC-1 a fingerprint that a record holds is made from no secret, and still changes with the text around the secret", async () => {
    const spec = (held: string): string => `---\nid: S-1\n---\n\n## Need\n\nUse ${held}.\r\n`;
    const recorded: Readonly<Record<string, (text: string) => Promise<string | undefined> | string>> = {
      gate: async (text) => (await fingerprintAll("/w", ["a.md"], memoryFs({ "/w/a.md": text })))["a.md"],
      need: needFingerprint,
      retry: storyBodyFingerprint,
    };
    for (const [name, fingerprint] of Object.entries(recorded)) {
      const first = await fingerprint(spec(databaseUrl("app", "spring2026")));
      expect.soft(first, name).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect.soft(await fingerprint(spec(databaseUrl("app", "summer2026"))), name).toBe(first);
      expect.soft(await fingerprint(spec("[masked:database-url]localhost")), `${name}: that of the masked text`).toBe(first);
      expect.soft(await fingerprint(spec(databaseUrl("app", "spring2026").replace("localhost", "remote"))), name).not.toBe(first);
    }
    const text = spec(databaseUrl("app", "spring2026"));
    expect(specFingerprint("a\r\nb\r\n")).toBe(fingerprintText("a\nb\n"));
    const record = { at: "2026-12-22T10:00:00.000Z", stage: "specs", target: "REQ-003", fingerprints: { "a.md": specFingerprint(text) } } as unknown as GateRecord;
    expect(gateState([record], new Map([["a.md", text]]))).toContain("No gate record of a changed request is for an older text.");
    expect(scryptSync).not.toHaveBeenCalled();
  });

  it("REQ-003/S-3/AC-2 upstream set", () => {
    const set = upstreamSet({ request: "REQ-003", stories: ["S-3"], dependsOn: ["S-1"], rules: ["TST-001"], anchors: ["docs/x.md#y"] });
    expect(set).toEqual([`${REQ}/request.md`, `${REQ}/stories/S-3.md`, `${REQ}/stories/S-1.md`, ".factory/rules/TST-001.md", "docs/x.md"]);
  });

  it("REQ-003/S-3/AC-2 anchor paths are normalized and listed once", () => {
    const set = upstreamSet({
      request: "REQ-003",
      stories: ["S-3"],
      dependsOn: [],
      rules: [],
      anchors: [`${REQ}/stories/S-3.md#AC-1`, "./docs/../docs/x.md#a", "docs/x.md", "README.md#intro"],
    });
    expect(set).toEqual([`${REQ}/request.md`, `${REQ}/stories/S-3.md`, "docs/x.md", "README.md"]);
  });

  it("REQ-003/S-3/AC-3 only differing or missing files are reported", () => {
    const recorded = { "a.md": "sha256:1", "b.md": "sha256:2", "c.md": "sha256:3" };
    const problems = compareUpstream(recorded, { "a.md": "sha256:1", "b.md": "sha256:9" });
    expect(problems.map((problem) => [problem.code, problem.path, problem.line])).toEqual([
      ["UPSTREAM_CHANGED", "b.md", 1],
      ["UPSTREAM_CHANGED", "c.md", 1],
    ]);
    expect(problems[0]?.message).toContain("b.md");
    expect(problems[1]?.message).toContain("deleted");
    expect(compareUpstream(recorded, { ...recorded, "d.md": "sha256:4" })).toEqual([]);
  });

  it("REQ-003/S-3/AC-3 fingerprints are read through the file system", async () => {
    const fs = memoryFs({ "/w/a.md": "A\r\n", "/w/b.md": "B\n" });
    const fingerprints = await fingerprintAll("/w", ["a.md", "b.md", "gone.md"], fs);
    expect(fingerprints).toEqual({ "a.md": fingerprintText("A\n"), "b.md": fingerprintText("B\n") });
    expect(await isGateValid({ fingerprints }, "/w", fs)).toBe(true);
    const edited = memoryFs({ "/w/a.md": "A2\n", "/w/b.md": "B\n" });
    expect(await checkGateRecord({ fingerprints }, "/w", edited)).toEqual([
      { code: "UPSTREAM_CHANGED", message: "a.md changed after the gate", line: 1, path: "a.md" },
    ]);
    expect(await isGateValid({ fingerprints }, "/w", edited)).toBe(false);
  });

  it("REQ-003/S-3/AC-4 a deleted file is named as deleted", async () => {
    const fingerprints = { "a.md": fingerprintText("A\n") };
    expect(await checkGateRecord({ fingerprints }, "/w", memoryFs({}))).toEqual([
      { code: "UPSTREAM_CHANGED", message: "a.md was deleted after the gate", line: 1, path: "a.md" },
    ]);
  });
});
