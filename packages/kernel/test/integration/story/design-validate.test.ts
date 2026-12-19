import { spawn } from "node:child_process";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { nodeFs } from "../../../src/cli/node-fs.ts";
import { gateStatus } from "../../../src/gate/run.ts";
import { validateDesign } from "../../../src/loop/design-validate.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../../../src/state/records.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { readSteps } from "../../../src/state/steps.ts";
import { designReadiness } from "../../../src/story/design.ts";
import { ANSWERS, ANSWERS_TEXT, DECISIONS, DECISIONS_TEXT, DOMAIN, dossierFiles, GATES, QUESTIONS } from "../../support/design-dossier.ts";
import { fx, git, jsonLines, MAIN, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const NOW = "2026-12-19T10:00:00.000Z";
const PROMPT = 'type "validate" to validate this dossier: ';
const PRESENT = [DOMAIN, DECISIONS, QUESTIONS, ANSWERS];

/** Sets the person's name and passes the design gate of REQ-010. */
async function gated(repo: StoryRepo): Promise<void> {
  await git(["config", "user.name", "Test Person"], repo.root);
  await gate(repo);
}

async function gate(repo: StoryRepo): Promise<void> {
  const result = await fx(["gate", "design", "REQ-010"], repo.root);
  expect(result.code, result.stdout + result.stderr).toBe(0);
}

interface Session {
  readonly events: string[];
  readonly run: () => ReturnType<typeof validateDesign>;
}

/** A call of `validateDesign` by a person at a terminal who types `answer`; `events` holds what reached `say` and `confirm`, in order. */
function session(repo: StoryRepo, answer: string | undefined): Session {
  const events: string[] = [];
  return {
    events,
    run: () =>
      validateDesign({
        root: repo.root,
        request: "REQ-010",
        interactive: true,
        agentRun: false,
        now: NOW,
        say: (line: string) => {
          events.push(`say ${line}`);
        },
        confirm: (prompt: string) => {
          events.push(`confirm ${prompt}`);
          return Promise.resolve(answer);
        },
      }),
  };
}

async function validations(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "design_validated");
}

async function readiness(repo: StoryRepo): Promise<unknown> {
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(repo.root, GATES_FILE))) ?? "");
  const record = (await gateStatus(records, "REQ-010", repo.root, nodeFs))["design"] ?? null;
  return designReadiness({ gate: record, steps: await readSteps(repo.root), request: "REQ-010", present: PRESENT });
}

/**
 * Runs the real `fx design validate REQ-010` in `cwd` as a person at a terminal who types `validate`: a test process has
 * pipes, so a preloaded module sets `isTTY` on stdin and stdout as a terminal sets it.
 */
async function validateAtTerminal(cwd: string): Promise<{ code: number | null; out: string }> {
  const dir = await mkdtemp(join(tmpdir(), "fx-tty-"));
  try {
    const preload = join(dir, "tty.mjs");
    await writeFile(
      preload,
      'Object.defineProperty(process.stdin, "isTTY", { value: true });\nObject.defineProperty(process.stdout, "isTTY", { value: true });\n',
    );
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (!key.startsWith("VITEST") && key !== "NODE_OPTIONS" && key !== "TEST" && key !== "FX_AGENT_RUN") env[key] = value;
    }
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", pathToFileURL(preload).href, MAIN, "design", "validate", "REQ-010"], { cwd, env });
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.on("error", reject);
      child.on("close", (code) => {
        resolve({ code, out });
      });
      child.stdin.end("validate\n");
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A C0 control character other than tab and line feed, or DEL: what a terminal acts on instead of printing. */
function isControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f;
}

describe("REQ-032/S-4 a person validates a gated dossier", () => {
  it("REQ-032/S-4/AC-4 any answer but validate declines, and validate after the summary appends one record bound to the gate", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);

      const declined = await session(repo, "yes").run();
      const declinedCodes = declined.problems.map((problem: Problem) => problem.code);
      expect(declinedCodes).toContain("DESIGN_VALIDATE_DECLINED");
      expect(declined.problems.find((problem: Problem) => problem.code === "DESIGN_VALIDATE_DECLINED")?.message).toBe("the dossier was not validated");
      expect(await validations(repo)).toEqual([]);

      const accepted = session(repo, " validate ");
      expect(await accepted.run()).toEqual({ problems: [] });
      const asked = accepted.events.indexOf(`confirm ${PROMPT}`);
      expect(asked, accepted.events.join("\n")).toBeGreaterThan(0);
      expect(accepted.events.filter((event) => event.startsWith("confirm "))).toHaveLength(1);
      expect(accepted.events.indexOf("say design dossier of REQ-010")).toBeGreaterThanOrEqual(0);
      expect(accepted.events.findIndex((event) => event.startsWith("say fingerprint: "))).toBeLessThan(asked);
      expect(accepted.events.slice(0, asked).every((event) => event.startsWith("say "))).toBe(true);

      const records = await validations(repo);
      expect(records).toHaveLength(1);
      const record = records[0] ?? {};
      expect(record["target"]).toBe("REQ-010");
      expect(record["by"]).toBe("Test Person");
      const design = (await jsonLines(repo.root, GATES)).filter((item) => item["stage"] === "design").at(-1);
      expect(record["fingerprints"]).toEqual(design?.["fingerprints"]);
      expect(Object.keys(record).sort()).toEqual(["at", "by", "fingerprints", "level", "step", "target"]);
    }, dossierFiles());
  });

  it("REQ-032/S-4/AC-4 a changed dossier is not gated until its gate runs again, and the readiness follows the latest gate", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);
      expect(await session(repo, "validate").run()).toEqual({ problems: [] });

      await appendFile(join(repo.root, DOMAIN), "Extra note.\n");
      const stale = await session(repo, "validate").run();
      expect(stale.problems.map((problem: Problem) => problem.code)).toEqual(["DESIGN_VALIDATE_NOT_GATED"]);
      expect(await validations(repo)).toHaveLength(1);

      await gate(repo);
      expect(await session(repo, "validate").run()).toEqual({ problems: [] });
      expect(await validations(repo)).toHaveLength(2);
      expect(await readiness(repo)).toEqual({ ready: true });

      await appendFile(join(repo.root, ANSWERS), "One more line.\n");
      expect(await readiness(repo)).toEqual({ ready: false, reason: "not-gated" });
    }, dossierFiles());
  });

  it("REQ-032/S-4/AC-4 an answers.md created after the gate is never validated", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);
      await writeFile(join(repo.root, ANSWERS), ANSWERS_TEXT);
      const result = await session(repo, "validate").run();
      expect(result.problems.map((problem: Problem) => problem.code)).toEqual(["DESIGN_VALIDATE_NOT_GATED"]);
      expect(await validations(repo)).toEqual([]);
    }, dossierFiles(false));
  });

  it("REQ-032/S-4/AC-4 fx design validate run in a story worktree records the validation in the main checkout", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);
      await git(["add", "-A"], repo.root);
      await git(["commit", "-q", "-m", "state: design gate"], repo.root);
      const worktree = join(repo.worktrees, "REQ-010-S-1");
      await git(["worktree", "add", "-q", "-b", "fx/REQ-010/S-1", worktree], repo.root);

      const result = await validateAtTerminal(worktree);
      expect(result.code, result.out).toBe(0);
      expect(await validations(repo)).toHaveLength(1);
      expect((await jsonLines(worktree, STEPS)).filter((record) => record["step"] === "design_validated")).toEqual([]);
    }, dossierFiles());
  });

  it("REQ-032/S-4/AC-3 a dossier title holding terminal escape sequences never reaches the terminal raw", async () => {
    // Printed on a terminal, ESC [1B ESC [2K moves the cursor down and erases the line there.
    const hostile = DECISIONS_TEXT.replace("Keep one dossier per request", "Keep one dossier per request\u001b[1B\u001b[2K");
    await withStoryRepo(async (repo) => {
      await git(["config", "user.name", "Test Person"], repo.root);
      await fx(["gate", "design", "REQ-010"], repo.root);
      const said = session(repo, undefined);
      await said.run();
      const raw = said.events.filter((event) => Array.from({ length: event.length }, (_, index) => event.charCodeAt(index)).some(isControl));
      expect(raw).toEqual([]);
    }, { ...dossierFiles(), [DECISIONS]: hostile });
  });
});
