import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { BREAKDOWN, breakdownText, CHECKLIST, checklistText, output, REQUEST } from "../../support/planner-repo.ts";
import { appendLine, fx, jsonLines, REQ, STEPS } from "../../support/story-repo.ts";
import { run, type RunResult } from "../../support/temp-workspace.ts";

const PROJECT_FILE = ".factory/project.yaml";
const QUESTIONS = ".factory/state/questions.jsonl";
const GATES = ".factory/state/gates.jsonl";
const DECLARED = "the request declares that no screen changes";

type Files = Readonly<Record<string, string>>;

/** A project of one component, `kernel`, with the `extra` lines of its configuration. */
function project(...extra: readonly string[]): string {
  return ["format: 1", "project:", "  id: demo", "  autonomy_level: L0", "components:", "  kernel:", "    path: packages/kernel", ...extra.map((line) => `    ${line}`), ""].join("\n");
}

/** REQ-010 with the front matter lines `front` (its type, and `screens`) and the `stories` lines. */
function request(front: readonly string[], stories: readonly string[] = []): string {
  return [
    "---",
    "format: 1",
    "id: REQ-010",
    ...front,
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    "- Double a number.",
    "- Halve a number.",
    "## Stories",
    ...stories,
    "",
  ].join("\n");
}

/** REQ-010 with a valid breakdown and its checklist, no dossier and no story. */
function broken(...front: readonly string[]): Files {
  return { [PROJECT_FILE]: project(), [REQUEST]: request(front), [BREAKDOWN]: breakdownText(), [CHECKLIST]: checklistText() };
}

async function writeFiles(root: string, files: Files): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

async function withWorkspace(files: Files, fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "fx-gate-bug-"));
  try {
    await writeFiles(root, files);
    await run("git", ["init", "-q"], root);
    await run("git", ["config", "user.name", "Ada"], root);
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function gateBreakdown(root: string): Promise<RunResult> {
  return fx(["gate", "breakdown", "REQ-010"], root);
}

/** The target, the source and the reason of each `design_skipped` record, oldest first. */
async function skips(root: string): Promise<unknown[][]> {
  return (await jsonLines(root, STEPS)).filter((item) => item["step"] === "design_skipped").map((item) => [item["target"], item["screen_source"], item["reason"]]);
}

/** The line of the printed problem `code`. */
function problemLine(result: RunResult, code: string): string {
  return result.stdout.split("\n").find((line) => line.includes(code)) ?? "";
}

describe("REQ-066/S-2 the breakdown gate of a bug", () => {
  it("REQ-066/S-2/AC-3 a bug that declares no screen change passes with one record, and a feature passes with none", async () => {
    await withWorkspace(broken("type: bug", "screens: unchanged"), async (root) => {
      for (const time of ["first", "second"]) {
        const result = await gateBreakdown(root);
        expect(result.code, `${time}: ${output(result)}`).toBe(0);
        expect(await skips(root), time).toEqual([["REQ-010", "request", DECLARED]]);
      }
    });
    await withWorkspace(broken("type: feature"), async (root) => {
      const result = await gateBreakdown(root);
      expect(result.code, output(result)).toBe(0);
      expect(await skips(root)).toEqual([]);
    });
  }, 60_000);

  it("REQ-066/S-2/AC-3 a bug that changes a screen and a bug in doubt are refused and record no skip", async () => {
    const cases: readonly [string, readonly string[], string, readonly string[]][] = [
      ["declared", ["type: bug", "screens: changed"], "BREAKDOWN_DESIGN_NOT_VALIDATED", ["fx design REQ-010"]],
      ["in doubt", ["type: bug"], "BREAKDOWN_SCREEN_UNKNOWN", ["screens:", "request.md", "question"]],
    ];
    for (const [name, front, code, named] of cases) {
      await withWorkspace(broken(...front), async (root) => {
        const result = await gateBreakdown(root);
        expect(result.code, `${name}: ${output(result)}`).toBe(1);
        for (const text of named) expect(problemLine(result, code), name).toContain(text);
        expect(result.stdout.match(/BREAKDOWN_(?:DESIGN_NOT_VALIDATED|SCREEN_UNKNOWN)/g), name).toEqual([code]);
        expect(await skips(root), name).toEqual([]);
      });
    }
  }, 60_000);

  it("REQ-066/S-2/AC-3 a skip is recorded again when its source is not the one of the last record", async () => {
    const declared = broken("type: bug", "screens: unchanged");
    const byComponent = { ...broken("type: bug"), [PROJECT_FILE]: project("has_screens: false") };
    await withWorkspace(declared, async (root) => {
      for (const files of [declared, byComponent, byComponent, declared]) {
        await writeFiles(root, files);
        const result = await gateBreakdown(root);
        expect(result.code, output(result)).toBe(0);
      }
      expect(await skips(root)).toEqual([
        ["REQ-010", "request", DECLARED],
        ["REQ-010", "component", "no component of the request has a screen"],
        ["REQ-010", "request", DECLARED],
      ]);
    });
  }, 60_000);

  it("REQ-066/S-2/AC-5 the answer unchanged passes the gate and is recorded with its question, and maybe stays refused", async () => {
    for (const [text, code] of [["unchanged", 0], ["maybe", 1]] as const) {
      await withWorkspace(broken("type: bug"), async (root) => {
        const id = "Q-REQ-010-1";
        await appendLine(root, QUESTIONS, {
          record: "question",
          at: "2026-12-26T10:00:00.000Z",
          level: "L0",
          id,
          target: "REQ-010",
          agent: "kernel",
          question: "Does the bug of REQ-010 change a screen? Answer changed or unchanged.",
          blocks: "design",
          recommended: "changed",
          why: "nothing says it",
        });
        await appendLine(root, QUESTIONS, { record: "answer", at: "2026-12-26T11:00:00.000Z", level: "L0", id, by: "Ada", text });
        const result = await gateBreakdown(root);
        expect(result.code, `${text}: ${output(result)}`).toBe(code);
        expect(await skips(root), text).toEqual(code === 0 ? [["REQ-010", "answer", `answer of Ada to ${id}: no screen changes`]] : []);
        expect(result.stdout.includes("BREAKDOWN_SCREEN_UNKNOWN"), text).toBe(code === 1);
      });
    }
  }, 60_000);
});

const SCREEN_FILE = "packages/kernel/src/ui/page.ts";

function story(id: string, predicted: string): string {
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    "title: A story",
    "component: kernel",
    "predicted_files:",
    `  - ${predicted}`,
    "rules: [TST-001]",
    "---",
    "## Behaviour",
    "Does it.",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
    "",
  ].join("\n");
}

function specsChecklist(target: string, items: readonly string[], anchor: string): string {
  return ["format: 1", "stage: specs", `target: ${target}`, "items:", ...items.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${anchor}`]), ""].join("\n");
}

const STORY_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];

const WITH_STORIES: Files = {
  [PROJECT_FILE]: project('screen_paths: ["src/ui/**"]'),
  ".factory/rules/TST-001.md": "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nTests name their AC.\n",
  [REQUEST]: request(["type: bug", "screens: unchanged"], ["- S-1 — Page", "- S-2 — Sum"]),
  [`${REQ}/stories/S-1.md`]: story("S-1", SCREEN_FILE),
  [`${REQ}/stories/S-2.md`]: story("S-2", "packages/kernel/src/sum.ts"),
  [`${REQ}/checklists/specs-S-1.yaml`]: specsChecklist("REQ-010/S-1", STORY_ITEMS, `${REQ}/stories/S-1.md#AC-1`),
  [`${REQ}/checklists/specs-S-2.yaml`]: specsChecklist("REQ-010/S-2", STORY_ITEMS, `${REQ}/stories/S-2.md#AC-1`),
  [`${REQ}/checklists/specs.yaml`]: specsChecklist("REQ-010", ["need-described", "scope-covered", "stories-gated", "rules-listed"], `${REQ}/request.md#stories`),
};

/** The messages of the `SCREEN_FILE_PREDICTED` problems in the last gate record. */
async function screenMessages(root: string): Promise<string[]> {
  const problems = (await jsonLines(root, GATES)).at(-1)?.["problems"] as { code: string; message: string }[] | undefined;
  return (problems ?? []).filter((item) => item.code === "SCREEN_FILE_PREDICTED").map((item) => item.message);
}

describe("REQ-066/S-2 the specs gate of a bug", () => {
  it("REQ-066/S-2/AC-4 a declared `unchanged` does not let a story predict a screen file", async () => {
    await withWorkspace(WITH_STORIES, async (root) => {
      const first = await fx(["gate", "specs", "REQ-010/S-1"], root);
      expect(first.code, output(first)).toBe(1);
      const own = await screenMessages(root);
      expect(own).toHaveLength(1);
      const ways = ["predicted_files", "screens: changed", "request.md", "breakdown.md", "architecture.md", "adr/", "stories/", "fx design REQ-010"];
      for (const text of ["S-1", SCREEN_FILE, "kernel", ...ways]) expect(own[0]).toContain(text);

      const second = await fx(["gate", "specs", "REQ-010/S-2"], root);
      expect(second.code, output(second)).toBe(0);

      const whole = await fx(["gate", "specs", "REQ-010"], root);
      expect(whole.code, output(whole)).toBe(1);
      const all = await screenMessages(root);
      expect(all).toHaveLength(1);
      expect(all[0]).toContain("S-1");
      expect(all[0]).toContain(SCREEN_FILE);
    });
  }, 60_000);
});

/** The exit code of the specs gate of S-1, and how many screen files it refuses, with the component at `path` and S-1 predicting `predicted`. */
async function gateSpelling(path: string, predicted: string): Promise<[number | null, number]> {
  const files = {
    ...WITH_STORIES,
    [PROJECT_FILE]: project('screen_paths: ["src/ui/**"]').replace("path: packages/kernel", `path: ${path}`),
    [`${REQ}/stories/S-1.md`]: story("S-1", predicted),
  };
  let found: [number | null, number] = [null, 0];
  await withWorkspace(files, async (root) => {
    const result = await fx(["gate", "specs", "REQ-010/S-1"], root);
    found = [result.code, (await screenMessages(root)).length];
  });
  return found;
}

describe("REQ-066/S-2 the specs gate of a bug whose paths are spelled another way", () => {
  it("REQ-066/S-2/AC-4 a screen file is refused however its predicted path is spelled", async () => {
    for (const predicted of [`./${SCREEN_FILE}`, "packages//kernel/src/ui/page.ts", "packages/kernel/src/lib/../ui/page.ts"]) {
      expect.soft(await gateSpelling("packages/kernel", predicted), predicted).toEqual([1, 1]);
    }
    const outside = "./packages/kernel/src/ui/../sum.ts";
    expect.soft(await gateSpelling("packages/kernel", outside), outside).toEqual([0, 0]);
  }, 60_000);

  it("REQ-066/S-2/AC-4 a screen file is refused however the path of its component is spelled", async () => {
    for (const path of ["packages/kernel/", "./packages/kernel", "packages//kernel"]) {
      expect.soft(await gateSpelling(path, SCREEN_FILE), path).toEqual([1, 1]);
    }
  }, 60_000);
});
