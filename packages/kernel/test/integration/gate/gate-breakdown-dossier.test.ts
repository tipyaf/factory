import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gateDesign, NOT_GATED, NOT_VALIDATED, validate } from "../../support/breakdown-dossier.ts";
import { DOMAIN, DOSSIER, dossierFiles } from "../../support/design-dossier.ts";
import { fx } from "../../support/story-repo.ts";
import { BREAKDOWN, breakdownText, CHECKLIST, checklistText, output, withPlannerRepo } from "../../support/planner-repo.ts";

const FILES = { ...dossierFiles(), [BREAKDOWN]: breakdownText(), [CHECKLIST]: checklistText() };

describe("REQ-032/S-7 fx gate breakdown follows the validation of the dossier", () => {
  it("REQ-032/S-7/AC-5 the gate fails before the validation, passes after it and fails again once the dossier changes", async () => {
    await withPlannerRepo(
      async (repo) => {
        await gateDesign(repo.root);

        const before = await fx(["gate", "breakdown", "REQ-010"], repo.root);
        expect(before.code, output(before)).toBe(1);
        expect(before.stdout.split("\n")).toContain(`${DOSSIER}:1 BREAKDOWN_DESIGN_NOT_VALIDATED ${NOT_VALIDATED}`);
        expect(before.stdout).toContain("gate breakdown REQ-010: fail");

        await validate(repo.root);
        const after = await fx(["gate", "breakdown", "REQ-010"], repo.root);
        expect(after.code, output(after)).toBe(0);
        expect(after.stdout).toContain("gate breakdown REQ-010: pass");

        await appendFile(join(repo.root, DOMAIN), "Extra note.\n");
        const changed = await fx(["gate", "breakdown", "REQ-010"], repo.root);
        expect(changed.code, output(changed)).toBe(1);
        expect(changed.stdout.split("\n")).toContain(`${DOSSIER}:1 BREAKDOWN_DESIGN_NOT_VALIDATED ${NOT_GATED}`);
      },
      undefined,
      FILES,
    );
  }, 120_000);
});
