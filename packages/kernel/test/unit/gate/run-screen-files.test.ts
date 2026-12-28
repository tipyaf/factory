import { describe, expect, it } from "vitest";
import { runGate } from "../../../src/gate/run.ts";
import type { RecordedProblem } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";

const PROJECT = [
  "format: 1",
  "components:",
  "  front:",
  "    path: packages/web",
  '    screen_paths: ["src/ui/**"]',
  "  core:",
  "    path: packages/core",
  "",
].join("\n");

/** The component and the predicted files of each story. */
const STORIES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  "S-1": ["front", ["packages/web/src/sum.ts", "packages/web/src/ui/page.ts"]],
  "S-2": ["core", ["packages/web/src/ui/menu/item.ts"]],
  // `src/ui` of a component that names no screen paths is no screen.
  "S-3": ["front", ["packages/web/src/sum.ts", "packages/core/src/ui/page.ts"]],
  "S-4": ["core", []],
};

function story(id: string, component: string, predicted: readonly string[]): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    "title: A story",
    `component: ${component}`,
    "rules: []",
    ...(predicted.length === 0 ? [] : ["predicted_files:", ...predicted.map((path) => `  - ${path}`)]),
    "---",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
  ].join("\n");
}

function checklist(target: string, items: readonly string[], anchor: string): string {
  return ["format: 1", "stage: specs", `target: ${target}`, "items:", ...items.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${anchor}`])].join("\n");
}

/** REQ-010 with the front matter lines `front` (its type, and `screens`) and the four stories. */
function files(front: readonly string[]): Record<string, string> {
  const request = [
    "---",
    "format: 1",
    "id: REQ-010",
    ...front,
    "title: Demo",
    "wave: W0",
    "components: [front, core]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    ...Object.keys(STORIES).map((id) => `- ${id} — A story`),
  ].join("\n");
  const found: Record<string, string> = {
    [`${ROOT}/.factory/project.yaml`]: PROJECT,
    [`${ROOT}/${REQ}/request.md`]: request,
    [`${ROOT}/${REQ}/checklists/specs.yaml`]: checklist("REQ-010", ["need-described", "scope-covered", "stories-gated", "rules-listed"], `${REQ}/request.md#stories`),
  };
  for (const [id, [component, predicted]] of Object.entries(STORIES)) {
    const path = `${REQ}/stories/${id}.md`;
    found[`${ROOT}/${path}`] = story(id, component, predicted);
    found[`${ROOT}/${REQ}/checklists/specs-${id}.yaml`] = checklist(`REQ-010/${id}`, ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"], `${path}#AC-1`);
  }
  return found;
}

async function screenProblems(target: string, texts: Readonly<Record<string, string>>): Promise<RecordedProblem[]> {
  const outcome = await runGate({ root: ROOT, stage: "specs", target, fs: memoryFs(texts), records: [], level: "L1", at: "2026-12-26T10:00:00.000Z" });
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record.problems.filter((item) => item.code === "SCREEN_FILE_PREDICTED");
}

/** The stories refused by their own gate, and the stories the gate of the request names. */
async function refused(texts: Readonly<Record<string, string>>): Promise<{ own: string[]; request: (string | undefined)[] }> {
  const own: string[] = [];
  for (const id of Object.keys(STORIES)) if ((await screenProblems(`REQ-010/${id}`, texts)).length > 0) own.push(id);
  const request = (await screenProblems("REQ-010", texts)).map((item) => /\bS-\d+\b/.exec(item.message)?.[0]);
  return { own, request: request.sort() };
}

describe("REQ-066/S-2 a story of a bug that predicts a screen file", () => {
  it("REQ-066/S-2/AC-2 only the stories that predict a screen file are refused, whatever the decision", async () => {
    for (const screens of ["unchanged", "changed"]) {
      expect(await refused(files(["type: bug", `screens: ${screens}`])), screens).toEqual({ own: ["S-1", "S-2"], request: ["S-1", "S-2"] });
    }
  });

  it("REQ-066/S-2/AC-2 a bug with a dossier and a feature are not refused, unlike the same bug without a dossier", async () => {
    const bug = files(["type: bug"]);
    expect((await refused(bug)).own).toEqual(["S-1", "S-2"]);
    const none = { own: [], request: [] };
    expect(await refused({ ...bug, [`${ROOT}/${REQ}/dossier/domain.md`]: "# Domain\n" }), "dossier").toEqual(none);
    expect(await refused(files(["type: feature"])), "feature").toEqual(none);
  });
});
