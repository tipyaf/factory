import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BREAKDOWN, breakdownText, breakdownWrittenRecords, checklistText, output, REQUEST_TEXT, withPlannerRepo } from "../../support/planner-repo.ts";
import { put } from "../../support/schedule-state.ts";
import { askedQuestions, screenQuestion } from "../../support/screen-question.ts";
import { fakeClaude, fx, git, jsonLines, STEPS } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

/** The codes of the problems a command printed with `--json`. */
function codes(result: RunResult): string[] {
  return (JSON.parse(result.stdout) as { problems: { code: string }[] }).problems.map((item) => item.code);
}

/** Runs `fx spec breakdown` with each of `extras` on REQ-010 as a bug with the lines `front`, and expects `code` alone each time, no agent and no record. */
async function expectRefused(front: string, code: string, extras: readonly (readonly string[])[], questions: readonly unknown[], files: Readonly<Record<string, string>> = {}): Promise<void> {
  await withPlannerRepo(
    async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{}]);
      for (const extra of extras) {
        const result = await fx(["spec", "breakdown", "REQ-010", ...extra, "--json"], repo.root, fake.env);
        expect(result.code, output(result)).toBe(1);
        expect(codes(result)).toEqual([code]);
        expect(await askedQuestions(repo.root)).toEqual(questions);
      }
      expect(await fake.calls()).toEqual([]);
      expect(await breakdownWrittenRecords(repo.root)).toEqual([]);
    },
    REQUEST_TEXT.replace("type: feature", front),
    files,
  );
}

describe("REQ-066/S-3 fx spec breakdown on a bug", () => {
  it("REQ-066/S-3/AC-2 a bug in doubt with a breakdown is refused each time and asked about once", async () => {
    await expectRefused("type: bug", "BREAKDOWN_WRITE_SCREEN_UNKNOWN", [[], ["--no-gate"]], [screenQuestion("REQ-010")], { [BREAKDOWN]: breakdownText() });
  }, 60_000);

  it("REQ-066/S-3/AC-2 a bug that declares a changed screen is refused with no question", async () => {
    await expectRefused("type: bug\nscreens: changed", "BREAKDOWN_WRITE_DESIGN_NOT_VALIDATED", [[]], []);
  }, 60_000);
});

const CREATED = "REQ-001";
const FOLDER = `.factory/requests/${CREATED}`;
const PROJECT = ["format: 1", "project:", "  id: demo", "  autonomy_level: L0", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n");
const ONE_STORY = ["---", "format: 1", `request: ${CREATED}`, "---", "## Stories", "### S-1 — Fix", "Component: kernel", "Depends on: none", "Needs: N-1", ""].join("\n");

/** A bug in doubt made by `fx request new`, with a valid breakdown and its checklist, whose question the user answered with `text`. */
async function withAnswered(text: string, fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "fx-screen-answer-"));
  try {
    await put(root, ".factory/project.yaml", PROJECT);
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    const created = await fx(["request", "new", "bug", "--title", "Fix", "--wave", "W0", "--component", "kernel", "--need", "It fails."], root);
    expect(created.code, output(created)).toBe(0);
    await put(root, `${FOLDER}/breakdown.md`, ONE_STORY);
    await put(root, `${FOLDER}/checklists/breakdown.yaml`, checklistText().replaceAll("REQ-010", CREATED));
    const answered = await fx(["question", "answer", `Q-${CREATED}-1`, "--text", text], root);
    expect(answered.code, output(answered)).toBe(0);
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("REQ-066/S-3 the user's answer", () => {
  it("REQ-066/S-3/AC-3 the answer unchanged passes the breakdown gate and is recorded with its question", async () => {
    await withAnswered("unchanged", async (root) => {
      const gate = await fx(["gate", "breakdown", CREATED], root);
      expect(gate.code, output(gate)).toBe(0);
      const skips = (await jsonLines(root, STEPS)).filter((item) => item["step"] === "design_skipped");
      expect(skips).toHaveLength(1);
      expect(skips[0]?.["target"]).toBe(CREATED);
      expect(skips[0]?.["reason"]).toContain(`Q-${CREATED}-1`);
    });
  }, 60_000);

  it("REQ-066/S-3/AC-3 the answer maybe leaves the gate refused, and the next breakdown asks once more", async () => {
    await withAnswered("maybe", async (root) => {
      const gate = await fx(["gate", "breakdown", CREATED], root);
      expect(gate.code, output(gate)).toBe(1);
      expect(output(gate)).toContain("BREAKDOWN_SCREEN_UNKNOWN");
      for (const time of ["first", "second"]) {
        const result = await fx(["spec", "breakdown", CREATED, "--json"], root, { FX_CLAUDE_BIN: "/nonexistent/claude" });
        expect(result.code, `${time}: ${output(result)}`).toBe(1);
        expect(codes(result), time).toEqual(["BREAKDOWN_WRITE_SCREEN_UNKNOWN"]);
        expect(await askedQuestions(root), time).toEqual([screenQuestion(CREATED, 1), screenQuestion(CREATED, 2)]);
      }
    });
  }, 60_000);
});
