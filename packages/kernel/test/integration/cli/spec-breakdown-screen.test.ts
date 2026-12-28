import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { askScreenQuestion } from "../../../src/state/screen-question.ts";
import { BREAKDOWN, breakdownText, breakdownWrittenRecords, checklistText, output, REQUEST_TEXT, withPlannerRepo } from "../../support/planner-repo.ts";
import { put } from "../../support/schedule-state.ts";
import { askedQuestions, QUESTIONS, screenQuestion } from "../../support/screen-question.ts";
import { appendLine, fakeClaude, fx, git, jsonLines, STEPS } from "../../support/story-repo.ts";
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

  it.each([
    ["a feature", "type: feature", []],
    ["a bug that declares its screens", "type: bug\nscreens: changed", ["BREAKDOWN_WRITE_DESIGN_NOT_VALIDATED"]],
  ])("REQ-066/S-3/AC-2 a questions file that cannot be read does not stop %s", async (_name, front, refusals) => {
    await withPlannerRepo(
      async (repo) => {
        const result = await fx(["spec", "breakdown", "REQ-010", "--no-gate", "--json"], repo.root, { FX_CLAUDE_BIN: "/nonexistent/claude" });
        expect(result.code, output(result)).toBe(1);
        expect(codes(result).filter((code) => code.startsWith("BREAKDOWN_WRITE_DESIGN") || code.startsWith("BREAKDOWN_WRITE_SCREEN"))).toEqual(refusals);
      },
      REQUEST_TEXT.replace("type: feature", front),
      { [QUESTIONS]: "<<<<<<< HEAD\n" },
    );
  }, 60_000);
});

const CREATED = "REQ-001";
const FOLDER = `.factory/requests/${CREATED}`;
const PROJECT = ["format: 1", "project:", "  id: demo", "  autonomy_level: L0", "components:", "  kernel:", "    path: packages/kernel", ""].join("\n");
const ONE_STORY = ["---", "format: 1", `request: ${CREATED}`, "---", "## Stories", "### S-1 — Fix", "Component: kernel", "Depends on: none", "Needs: N-1", ""].join("\n");

/** A bug in doubt made by `fx request new`, with a valid breakdown and its checklist, whose question is open. */
async function withAsked(fn: (root: string) => Promise<void>): Promise<void> {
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
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function answer(root: string, text: string): Promise<void> {
  const answered = await fx(["question", "answer", `Q-${CREATED}-1`, "--text", text], root);
  expect(answered.code, output(answered)).toBe(0);
}

/** The bug of `withAsked`, whose question the user answered with `text`. */
async function withAnswered(text: string, fn: (root: string) => Promise<void>): Promise<void> {
  await withAsked(async (root) => {
    await answer(root, text);
    await fn(root);
  });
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

/** What `fx schedule status` prints for the bug. */
async function status(root: string): Promise<string> {
  const result = await fx(["schedule", "status", CREATED], root);
  expect(result.code, output(result)).toBe(0);
  return result.stdout;
}

/** Runs the breakdown gate, which must refuse; returns what it printed. */
async function refusedGate(root: string): Promise<string> {
  const gate = await fx(["gate", "breakdown", CREATED], root);
  expect(gate.code, output(gate)).toBe(1);
  return output(gate);
}

describe("REQ-066/S-3 the answer after a refused breakdown gate", () => {
  it("REQ-066/S-3/AC-5 the answer ends the wait on a gate refused for the doubt, not on one refused after it", async () => {
    await withAsked(async (root) => {
      expect(await refusedGate(root)).toContain("BREAKDOWN_SCREEN_UNKNOWN");

      await answer(root, "unchanged");
      const answered = await status(root);
      expect(answered).toContain("design=skipped ");
      expect(answered).not.toContain("gate failed");
      expect(answered).toContain(`-> fx gate breakdown ${CREATED}`);

      // The gate now fails for another reason, after the answer: only the person can end this wait.
      await put(root, `${FOLDER}/checklists/breakdown.yaml`, ["format: 1", "stage: breakdown", `target: ${CREATED}`, "items: []", ""].join("\n"));
      expect(await refusedGate(root)).not.toContain("BREAKDOWN_SCREEN_UNKNOWN");
      expect(await status(root)).toContain(`waiting: ${CREATED} gate failed`);
    });
  }, 60_000);
});

describe("REQ-066/S-3 two askers at the same time", () => {
  it("REQ-066/S-3/AC-2 askers at the same time leave one question, and wait for the lock of the questions file", async () => {
    await withAsked(async (root) => {
      const file = join(root, QUESTIONS);
      await rm(file);
      await Promise.all(Array.from({ length: 8 }, () => askScreenQuestion(root, CREATED)));
      expect(await askedQuestions(root)).toEqual([screenQuestion(CREATED)]);

      // Another process holds the lock and appends the question before it lets go.
      await rm(file);
      const lock = join(root, ".factory/state/questions.lock");
      await mkdir(lock);
      const asking = askScreenQuestion(root, CREATED);
      await sleep(300);
      await appendLine(root, QUESTIONS, { record: "question", at: new Date().toISOString(), level: "L0", ...screenQuestion(CREATED) });
      await rm(lock, { recursive: true });
      await asking;
      expect(await askedQuestions(root)).toEqual([screenQuestion(CREATED)]);
    });
  }, 60_000);
});
