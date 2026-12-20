import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import { dossierFiles, GATES } from "../../support/design-dossier.ts";
import { appendLine, fakeClaude, fx, jsonLines, REQ, STEPS, type FakeClaude } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  DARWIN,
  expectFailRecord,
  expectNothingStarted,
  expectPlatformProblem,
  inProcess,
  problemLines,
  REQUEST_TEXT,
  withDesignerRepo,
  type DesignerRepo,
  type Returned,
} from "../../support/designer-repo.ts";

interface Input {
  readonly name: string;
  /** The text of `request.md`, none when null. */
  readonly requestText: string | null;
  readonly extra: Readonly<Record<string, string>>;
  /** Gate the dossier and record its validation before the runs. */
  readonly validate: boolean;
  /** The code and a part of the message of the input's problem. */
  readonly code: string;
  readonly named: string;
}

const INPUTS: readonly Input[] = [
  { name: "no request.md", requestText: null, extra: {}, validate: false, code: "DESIGN_WRITE_REQUEST_MISSING", named: "request.md not found" },
  { name: "a new_app request", requestText: REQUEST_TEXT.replace("type: feature", "type: new_app"), extra: {}, validate: false, code: "DESIGN_WRITE_TYPE", named: "new_app" },
  { name: "a validated dossier", requestText: REQUEST_TEXT, extra: dossierFiles(), validate: true, code: "DESIGN_WRITE_VALIDATED", named: "validated" },
  { name: "no Need line", requestText: REQUEST_TEXT.replace("Numbers.\n", "  \n"), extra: {}, validate: false, code: "DESIGN_WRITE_REQUEST_INVALID", named: "Need" },
];

/** Passes the design gate of REQ-010 with no verifier and appends a validation bound to the gate's fingerprints. */
async function validated(repo: DesignerRepo): Promise<void> {
  const gate = await fx(["gate", "design", "REQ-010"], repo.root);
  expect(gate.code, gate.stdout + gate.stderr).toBe(0);
  const record = (await jsonLines(repo.root, GATES)).filter((item) => item["stage"] === "design").at(-1);
  expect(record?.["result"]).toBe("pass");
  await appendLine(repo.root, STEPS, {
    at: "2026-12-19T10:00:00.000Z",
    level: "L0",
    target: "REQ-010",
    step: "design_validated",
    by: "Ada",
    fingerprints: record?.["fingerprints"],
  });
}

/** Every file of the request folder with its text, by path relative to it. */
async function folder(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(join(root, REQ), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[path] = await readFile(path, "utf8");
  }
  return files;
}

async function call(repo: DesignerRepo, fake: FakeClaude, followAny?: boolean): Promise<Returned> {
  return inProcess(fake, () =>
    followAny === undefined ? runDesigner({ root: repo.root, request: "REQ-010", turn: 1 }) : runDesigner({ root: repo.root, request: "REQ-010", turn: 1, followAny }),
  );
}

describe("REQ-032/S-5 the platform is asked before the input, and an unfit input starts nothing", () => {
  it("REQ-032/S-5/AC-6 followAny false gives the platform refusal alone, then the input's own problem on darwin, and neither starts anything", async () => {
    for (const input of INPUTS) {
      await withDesignerRepo(
        async (repo) => {
          if (input.validate) await validated(repo);
          const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
          const before = await folder(repo.root);

          const refused = await call(repo, fake, false);
          expect(refused.printed, input.name).toBe("");
          expectPlatformProblem(refused);
          await expectNothingStarted(repo, fake);
          expect(await folder(repo.root), input.name).toEqual(before);
          await expectFailRecord(repo.root, 1, refused);

          const result = await call(repo, fake);
          expect(result.printed, input.name).toBe("");
          if (DARWIN) {
            expect(result.ok, input.name).toBe(false);
            expect(
              result.problems.map((item) => item.code),
              `${input.name}\n${problemLines(result)}`,
            ).toEqual([input.code]);
            expect(result.problems[0]?.message, input.name).toContain(input.named);
          } else expectPlatformProblem(result);
          await expectNothingStarted(repo, fake);
          expect(await folder(repo.root), input.name).toEqual(before);
          await expectFailRecord(repo.root, 2, result);
        },
        input.requestText,
        input.extra,
      );
    }
  }, 300_000);
});
