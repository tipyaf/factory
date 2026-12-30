import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { differingPart, IDENTITY_PARTS, identityDigest, type CheckIdentity } from "../../../src/story/check-identity.ts";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

const identity = (changes: Partial<CheckIdentity> = {}): CheckIdentity => ({
  files: sha("files"),
  base: sha("base"),
  selection: sha("selection"),
  settings: sha("settings"),
  environment: sha("environment"),
  tools: sha("tools"),
  dependencies: sha("dependencies"),
  ...changes,
});

describe("the identity of a check", () => {
  it("REQ-081/S-1/AC-6 finds no part and gives the same digest for two equal identities", () => {
    expect(differingPart(identity(), identity())).toBeUndefined();
    expect(identityDigest(identity())).toBe(identityDigest(identity()));
    expect(identityDigest(identity())).toMatch(/^(sha256:)?[0-9a-f]{64}$/);
  });

  it("REQ-081/S-1/AC-6 names the one part that differs, each with a digest of its own", () => {
    expect(IDENTITY_PARTS).toEqual(["files", "base", "selection", "settings", "environment", "tools", "dependencies"]);
    const digests = new Set([identityDigest(identity())]);
    for (const part of IDENTITY_PARTS) {
      const other = identity({ [part]: sha("another content") });
      expect(differingPart(identity(), other), part).toBe(part);
      expect(differingPart(other, identity()), part).toBe(part);
      digests.add(identityDigest(other));
    }
    // The same new value in another part is another digest too.
    expect(digests.size).toBe(IDENTITY_PARTS.length + 1);
  });

  it("REQ-081/S-1/AC-6 names the first part in the order of the parts when two differ", () => {
    const other = identity({ tools: sha("other tools"), base: sha("other base") });
    expect(differingPart(identity(), other)).toBe("base");
    expect(identityDigest(other)).not.toBe(identityDigest(identity()));
  });
});
