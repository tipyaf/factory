import { describe, expect, it } from "vitest";
import { checkGateRecord } from "../../../src/gate/fingerprint.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import { gateStatus, runGate, type GateOutcome } from "../../../src/gate/run.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const ROOT = "/w";
const REQ = ".factory/requests/REQ-010";
const REQUEST = `${REQ}/request.md`;
const DOSSIER = `${REQ}/dossier`;
const DOMAIN = `${DOSSIER}/domain.md`;
const DECISIONS = `${DOSSIER}/decisions.md`;
const QUESTIONS = `${DOSSIER}/questions.md`;
const ANSWERS = `${DOSSIER}/answers.md`;
const BREAKDOWN = `${REQ}/breakdown.md`;
const STORY_ONE = `${REQ}/stories/S-1.md`;
const CHECKLIST = `${REQ}/checklists/design.yaml`;
const RULE = ".factory/rules/CODE-002.md";
const AT = "2026-12-19T10:00:00.000Z";

const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

const DOMAIN_LINES: readonly string[] = [
  ...FRONT, // 1-4
  "## Actors", // 5
  "A maintainer.", // 6
  "", // 7
  "## Data", // 8
  "The request folder.", // 9
  "", // 10
  "## Business rules", // 11
  "- R-1 — A request has one dossier.", // 12
  "", // 13
  "## Edge cases", // 14
  "A request with no scope.", // 15
  "", // 16
  "## Permissions", // 17
  "Any maintainer.", // 18
  "", // 19
  "## Volumes", // 20
  "One dossier per request.", // 21
];

const DECISIONS_LINES: readonly string[] = [
  ...FRONT, // 1-4
  "## Decisions", // 5
  "", // 6
  "### D-1 — Keep one dossier per request", // 7
  "Decided by: factory", // 8
  "Cites: CODE-002", // 9
  "Why: the request is the unit of design.", // 10
  "Question: Q-1", // 11
];

const QUESTIONS_LINES: readonly string[] = [
  ...FRONT, // 1-4
  "## Questions", // 5
  "", // 6
  "### Q-1 — Who validates", // 7
  "Question: Who validates the dossier?", // 8
  "Blocking: no", // 9
  "Blocks: nothing", // 10
  "Recommended: the maintainer", // 11
  "Why: only a person validates", // 12
  "Rules: none", // 13
];

const ANSWERS_LINES: readonly string[] = [
  ...FRONT, // 1-4
  "## Answers", // 5
  "", // 6
  "### Q-1", // 7
  "Answer: the maintainer", // 8
  "Source: recommended", // 9
];

function requestText(id: string, stories: readonly string[] | undefined): string {
  const lines = ["---", "format: 1", `id: ${id}`, "type: feature", "title: Demo", "wave: W0", "components: [kernel]", "---", "## Need", "Why.", "## Scope", "- Design it."];
  if (stories !== undefined) lines.push("## Stories", ...stories);
  return lines.join("\n");
}

function designChecklist(): string {
  const items: readonly (readonly [string, string])[] = [
    ["domain-complete", `${DOMAIN}#business-rules`],
    ["questions-resolved", `${QUESTIONS}#questions`],
    ["decisions-recorded", `${DECISIONS}#decisions`],
    ["request-faithful", `${REQUEST}#need`],
    ["rules-respected", `${DECISIONS}#decisions`],
    ["english", `${DOMAIN}#actors`],
  ];
  const lines = ["format: 1", "stage: design", "target: REQ-010", "items:"];
  for (const [id, anchor] of items) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${anchor}`);
  return lines.join("\n");
}

const STORY_REQ = ".factory/requests/REQ-011";
const STORY = `${STORY_REQ}/stories/S-1.md`;
const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

function storyText(request: string, extra: readonly string[] = []): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    `request: ${request}`,
    "title: Story one",
    "component: kernel",
    "rules: [CODE-002]",
    ...extra,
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

function storyChecklist(stage: string, items: readonly string[]): string {
  const lines = ["format: 1", `stage: ${stage}`, "target: REQ-011/S-1", "items:"];
  for (const id of items) lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${STORY}#AC-1`);
  return lines.join("\n");
}

const FILES: Readonly<Record<string, string>> = {
  [`${ROOT}/.factory/project.yaml`]: "format: 1\ncomponents:\n  kernel: {}\n",
  [`${ROOT}/${RULE}`]: "---\nformat: 1\nid: CODE-002\nkind: default\n---\nText.\n",
  [`${ROOT}/${REQUEST}`]: requestText("REQ-010", []),
  [`${ROOT}/${DOMAIN}`]: DOMAIN_LINES.join("\n"),
  [`${ROOT}/${DECISIONS}`]: DECISIONS_LINES.join("\n"),
  [`${ROOT}/${QUESTIONS}`]: QUESTIONS_LINES.join("\n"),
  [`${ROOT}/${ANSWERS}`]: ANSWERS_LINES.join("\n"),
  [`${ROOT}/${CHECKLIST}`]: designChecklist(),
  [`${ROOT}/${STORY_REQ}/request.md`]: requestText("REQ-011", ["- S-1 — Story one"]),
  [`${ROOT}/${STORY}`]: storyText("REQ-011"),
  [`${ROOT}/${STORY_REQ}/checklists/specs-S-1.yaml`]: storyChecklist("specs", SPECS_ITEMS),
  [`${ROOT}/${STORY_REQ}/checklists/build-S-1.yaml`]: storyChecklist("build", BUILD_ITEMS),
};

function without(files: Readonly<Record<string, string>>, ...paths: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([key]) => !paths.some((path) => key === `${ROOT}/${path}` || key.startsWith(`${ROOT}/${path}/`))));
}

async function gate(files: Readonly<Record<string, string>>, stage: Stage = "design", target = "REQ-010", records: readonly GateRecord[] = []): Promise<GateOutcome> {
  return runGate({ root: ROOT, stage, target, fs: memoryFs(files), records, level: "L1", at: AT });
}

async function record(files: Readonly<Record<string, string>>, stage: Stage = "design", target = "REQ-010", records: readonly GateRecord[] = []): Promise<GateRecord> {
  const outcome = await gate(files, stage, target, records);
  if (outcome.kind !== "done") throw new Error(`no record: ${outcome.checklist}`);
  return outcome.record;
}

function located(result: GateRecord): string[] {
  return result.problems.map((problem) => `${problem.code} ${problem.path}:${String(problem.line)}`);
}

function find(result: GateRecord, code: string): string | undefined {
  const problem = result.problems.find((entry) => entry.code === code);
  return problem === undefined ? undefined : `${problem.path}:${String(problem.line)} ${problem.message}`;
}

describe("REQ-032/S-2 the design gate on a request target", () => {
  it("REQ-032/S-2/AC-3 the gate of a dossier passes and fingerprints what it read, and needs its checklist", async () => {
    const result = await record(FILES);
    expect([result.stage, result.target, result.result]).toEqual(["design", "REQ-010", "pass"]);
    expect(result.problems).toEqual([]);
    expect(Object.keys(result.fingerprints).sort()).toEqual([REQUEST, RULE, DOMAIN, DECISIONS, QUESTIONS, ANSWERS].sort());
    const unanswered = await record(without(FILES, ANSWERS));
    expect(unanswered.result).toBe("pass");
    expect(unanswered.problems).toEqual([]);
    expect(Object.keys(unanswered.fingerprints).sort()).toEqual([REQUEST, RULE, DOMAIN, DECISIONS, QUESTIONS].sort());
    expect(await gate(without(FILES, CHECKLIST))).toEqual({ kind: "missing-checklist", checklist: CHECKLIST });
  });

  it("REQ-032/S-2/AC-4 an open question or a missing or defective dossier fails the gate with the file and the code", async () => {
    const blocking = [
      ...QUESTIONS_LINES,
      "", // 14
      "### Q-2 — Who deploys", // 15
      "Question: Who deploys the factory?", // 16
      "Blocking: yes", // 17
      "Blocks: the design", // 18
      "Recommended: the maintainer", // 19
      "Why: someone must", // 20
      "Rules: none", // 21
    ];
    const open = await record({ ...FILES, [`${ROOT}/${QUESTIONS}`]: blocking.join("\n") });
    expect(open.result).toBe("fail");
    expect(find(open, "DESIGN_QUESTION_OPEN")).toBe(`${QUESTIONS}:15 Q-2 is blocking and has no answer`);

    const untracedFiles = without({ ...FILES, [`${ROOT}/${DECISIONS}`]: DECISIONS_LINES.filter((line) => line !== "Question: Q-1").join("\n") }, ANSWERS);
    const untraced = await record(untracedFiles);
    expect(untraced.result).toBe("fail");
    expect(find(untraced, "DESIGN_QUESTION_UNTRACED")).toBe(`${QUESTIONS}:7 Q-1 is not blocking, has no answer and no decision names it in a Question field`);

    const missing = await record(without(FILES, DOSSIER));
    expect(missing.result).toBe("fail");
    expect(find(missing, "DESIGN_MISSING")).toBe(`${DOSSIER}:1 dossier/ not found`);

    const defective = await record({ ...FILES, [`${ROOT}/${DOMAIN}`]: DOMAIN_LINES.map((line, index) => (index === 11 ? "- R-2 — x" : line)).join("\n") });
    expect(defective.result).toBe("fail");
    expect(located(defective)).toContain(`DOSSIER_BUSINESS_RULE ${DOMAIN}:12`);
  });

  it("REQ-032/S-2/AC-4 a request with no Stories section passes until it has a story file, and later stages' files are not the design's", async () => {
    const noStories = { ...FILES, [`${ROOT}/${REQUEST}`]: requestText("REQ-010", undefined) };
    const waiting = await record(noStories);
    expect(waiting.problems).toEqual([]);
    expect(waiting.result).toBe("pass");

    const withStory = await record({ ...noStories, [`${ROOT}/${STORY_ONE}`]: storyText("REQ-010") });
    expect(withStory.result).toBe("fail");
    expect(withStory.problems.filter((problem) => problem.code === "SECTION_MISSING").map((problem) => problem.path)).toContain(REQUEST);

    const noNeeds = ["---", "format: 1", "request: REQ-010", "---", "## Stories", "### S-1 — Story one", "Component: kernel", "Depends on: none", ""].join("\n");
    const later = await record({
      ...FILES,
      [`${ROOT}/${REQUEST}`]: requestText("REQ-010", ["- S-1 — Story one"]),
      [`${ROOT}/${BREAKDOWN}`]: noNeeds,
      [`${ROOT}/${STORY_ONE}`]: storyText("REQ-010", ["owner: me"]),
    });
    expect(later.problems.filter((problem) => problem.path === BREAKDOWN || problem.path === STORY_ONE)).toEqual([]);
    expect(later.problems).toEqual([]);
    expect(later.result).toBe("pass");
  });

  it("REQ-032/S-2/AC-5 a changed dossier file, answer or request stales the gate, a dossier file added after it, and design is no earlier stage of a story's gate", async () => {
    const design = await record(FILES);
    const status = await gateStatus([design], "REQ-010", ROOT, memoryFs(FILES));
    expect(status).toEqual({ design, breakdown: null, architecture: null, specs: null, acceptance: null });
    expect(Object.keys(status)).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    for (const path of [DOMAIN, ANSWERS, REQUEST]) {
      const edited = memoryFs({ ...FILES, [`${ROOT}/${path}`]: `${FILES[`${ROOT}/${path}`] ?? ""}\nMore.\n` });
      expect((await gateStatus([design], "REQ-010", ROOT, edited)).design, path).toBeNull();
      expect((await checkGateRecord(design, ROOT, edited)).map((problem) => [problem.code, problem.path]), path).toEqual([["UPSTREAM_CHANGED", path]]);
    }
    const before = await record(without(FILES, ANSWERS));
    expect((await gateStatus([before], "REQ-010", ROOT, memoryFs(without(FILES, ANSWERS)))).design).toEqual(before);
    const added = memoryFs(FILES);
    expect(await checkGateRecord(before, ROOT, added)).toEqual([]);
    expect((await gateStatus([before], "REQ-010", ROOT, added)).design).toBeNull();

    const specs = await record(FILES, "specs", "REQ-011/S-1");
    expect(specs.problems).toEqual([]);
    expect(specs.result).toBe("pass");
    expect(Object.keys(await gateStatus([specs], "REQ-011/S-1", ROOT, memoryFs(FILES)))).toEqual(["specs", "build"]);
    const build = await record(FILES, "build", "REQ-011/S-1", [specs]);
    expect(build.problems.filter((problem) => problem.message.includes("design"))).toEqual([]);
    expect(build.problems).toEqual([]);
    expect(build.result).toBe("pass");
  });
});
