import { describe, expect, it } from "vitest";
import { SEMANTIC_ITEMS } from "../../../src/gate/required-items.ts";

describe("SEMANTIC_ITEMS", () => {
  it("REQ-018/S-3/AC-3 lists two specs items and no build item for the verifier", () => {
    expect(SEMANTIC_ITEMS).toEqual({ design: ["request-faithful", "rules-respected", "english"], breakdown: ["stories-sized", "mapping-faithful"], architecture: ["stories-mapped", "interfaces-defined"], specs: ["behaviour-described", "ac-verifiable"], build: [], acceptance: [] });
  });
});
