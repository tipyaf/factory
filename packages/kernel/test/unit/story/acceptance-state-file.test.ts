import { describe, expect, it } from "vitest";
import { amendedFiles } from "../../../src/story/amend.ts";
import { isStateFile } from "../../../src/story/sync.ts";

const ACCEPTANCE = ".factory/requests/REQ-010/checklists/acceptance.yaml";
const BUILD = ".factory/requests/REQ-010/checklists/build-S-1.yaml";
const SPECS = ".factory/requests/REQ-010/checklists/specs-S-1.yaml";
const STORY = ".factory/requests/REQ-010/stories/S-1.md";

describe("REQ-027/S-3 the acceptance checklist is a state file", () => {
  it("REQ-027/S-3/AC-6 isStateFile accepts the acceptance and build checklists, not a specs checklist or a story", () => {
    expect([ACCEPTANCE, BUILD, SPECS, STORY].map(isStateFile)).toEqual([true, true, false, false]);
  });

  it("REQ-027/S-3/AC-6 amendedFiles leaves out the acceptance and build checklists", () => {
    expect(amendedFiles([ACCEPTANCE, BUILD, SPECS, STORY], "REQ-010")).toEqual([SPECS, STORY]);
  });
});
