import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Json } from "../../support/review-file.ts";
import { HIGH as HIGH_FINDING } from "../../support/review-journal.ts";
import { printOf, threeRefusals } from "../../support/review-keep.ts";
import {
  about,
  chainFaults,
  checkArgs,
  GUIDE_FILE,
  journalLines,
  PR,
  prepareArgs,
  printsOf,
  REASON,
  refusal,
  said,
  withPull,
  type Env,
  type PullRepo,
} from "../../support/review-records.ts";
import { run as runProgram, type RunResult } from "../../support/temp-workspace.ts";

const LOCK_TAKEOVER = fileURLToPath(new URL("../../support/lock-takeover.ts", import.meta.url));
const HIGH = "R1-1";
const MEDIUM = "R1-2";
const OTHER_HEAD = "e5".repeat(20);

interface Refused {
  readonly repo: PullRepo;
  readonly prints: ReadonlyMap<string, string>;
  /** `accept` and `decide` on the refused head. They read the journal only: their `gh` does not exist. */
  readonly accept: (options: Readonly<Record<string, string>>, env?: Env) => Promise<RunResult>;
  readonly decide: (options: readonly string[], env?: Env) => Promise<RunResult>;
  /** The options of `accept` and of `decide` that name a finding. */
  readonly finding: (id: string) => { readonly finding: string; readonly print: string };
}

/** A pull request whose round 1 is a NO-GO for the high `R1-1` and the medium `R1-2`. */
async function withRefusal(fn: (refused: Refused) => Promise<void>): Promise<void> {
  await withPull(async (repo) => {
    const { head, path, review } = repo;
    const prepared = await review(await prepareArgs(repo, head, "one"));
    expect(prepared.code, said(prepared)).toBe(0);
    const checked = await review(await checkArgs(repo, head, "one", refusal()));
    expect([checked.code, checked.stdout.split("\n")[0]], said(checked)).toEqual([1, `VERDICT NO-GO ${head}`]);
    const prints = await printsOf(repo);
    const run = (args: readonly string[], env: Env = {}): Promise<RunResult> => review(args, { FX_GH_BIN: path("no-gh"), ...env });
    await fn({
      repo,
      prints,
      accept: (options, env) => {
        const all = { pr: String(PR), head, "changed-by-me": "no", reason: REASON, ...options };
        return run(["accept", ...Object.entries(all).flatMap(([name, value]) => [`--${name}`, value])], env);
      },
      decide: (options, env) => run(["decide", ...about(head), ...options], env),
      finding: (id) => ({ finding: id, print: prints.get(id) ?? "" }),
    });
  });
}

type Case = readonly [name: string, code: string, run: () => Promise<RunResult>];

/** Each of `cases` is refused with its code and exit code 1, and adds no line to the journal. */
async function expectRefusals(repo: PullRepo, cases: readonly Case[]): Promise<void> {
  const before = await journalLines(repo);
  for (const [name, code, run] of cases) {
    const refused = await run();
    expect(said(refused), name).toMatch(new RegExp(`\\b${code}\\b`));
    expect(refused.code, name).toBe(1);
    expect(await journalLines(repo), name).toEqual(before);
  }
}

const NOBODY: Env = { FX_ACTOR: "" };
const AGENT: Env = { FX_AGENT_RUN: "1" };
const ORCHESTRATOR: Env = { FX_ACTOR: "orchestrator" };
const BY_ADA = ["--name", "Ada", "--reason", REASON];

const lastLine = async (repo: PullRepo): Promise<Json | undefined> => (await journalLines(repo)).at(-1);

describe("REQ-068/S-2 who decides", () => {
  it("REQ-068/S-2/AC-5 lets the user, and an orchestrator that changed nothing, accept a medium finding in writing", async () => {
    await withRefusal(async ({ repo, prints, accept, finding }) => {
      const medium = finding(MEDIUM);
      const decision = { kind: "decision", action: "accept", finding: { id: MEDIUM, print: prints.get(MEDIUM) }, file: null, head: repo.head, name: null, reason: REASON };
      const first = await accept(medium, ORCHESTRATOR);
      expect(first.code, said(first)).toBe(0);
      expect(await lastLine(repo)).toMatchObject({ ...decision, seq: 3, actor: "orchestrator", changed_by_me: false });
      const second = await accept({ ...medium, "changed-by-me": "yes" });
      expect(second.code, said(second)).toBe(0);
      expect(await lastLine(repo)).toMatchObject({ ...decision, seq: 4, actor: "user", changed_by_me: true });
      expect(await chainFaults(repo)).toEqual([]);

      // The high finding still blocks.
      const status = await repo.review(["status", "--pr", String(PR)]);
      expect([status.code, status.stdout.split("\n").includes(`VERDICT NO-GO ${repo.head}`)], said(status)).toEqual([1, true]);

      // The write of the last line stopped one byte before its end: a command refuses, or what it writes can be read.
      const journal = join(repo.kept, "journal.jsonl");
      await writeFile(journal, (await readFile(journal, "utf8")).replace(/\n$/, ""));
      const third = await accept(medium);
      expect(third.code === 0 || said(third).includes("REVIEW_JOURNAL_BROKEN"), said(third)).toBe(true);
      const after = await repo.review(["status", "--pr", String(PR)]);
      expect([third.code, said(after).includes("REVIEW_JOURNAL_BROKEN")], said(third) + said(after)).not.toEqual([0, true]);
    });
  });

  it("REQ-068/S-2/AC-5 refuses an accept of the own change, of a high finding, without an actor or about something else", async () => {
    await withRefusal(async ({ repo, accept, finding }) => {
      const medium = finding(MEDIUM);
      await expectRefusals(repo, [
        ["its own change", "REVIEW_ACCEPT_OWN", () => accept({ ...medium, "changed-by-me": "yes" }, ORCHESTRATOR)],
        ["a high one, by the orchestrator", "REVIEW_DECISION", () => accept(finding(HIGH), ORCHESTRATOR)],
        ["a high one, by the user", "REVIEW_DECISION", () => accept(finding(HIGH))],
        ["no actor", "ACTOR_MISSING", () => accept(medium, NOBODY)],
        ["an unknown actor", "ACTOR_INVALID", () => accept(medium, { FX_ACTOR: "reviewer" })],
        ["inside an agent run", "ACTOR_AGENT_RUN", () => accept(medium, AGENT)],
        ["another fingerprint", "REVIEW_PRINT", () => accept({ ...medium, print: finding(HIGH).print })],
        ["another head", "REVIEW_DECISION", () => accept({ ...medium, head: OTHER_HEAD })],
        ["a finding that is not open", "REVIEW_DECISION", () => accept({ ...medium, finding: "R1-9" })],
        ["19 characters and spaces", "REVIEW_DECISION", () => accept({ ...medium, reason: ` ${"x".repeat(19)} ` })],
      ]);
    });
  });

  it("REQ-068/S-2/AC-5 lets the user alone pass a high finding, by name, and never as a plain GO", async () => {
    await withRefusal(async ({ repo, prints, accept, decide, finding }) => {
      const high = ["--finding", HIGH, "--print", finding(HIGH).print];
      const passed = await decide([...high, "--name", "Ada", "--reason", "x".repeat(20)]);
      expect(passed.code, said(passed)).toBe(0);
      const decision = { kind: "decision", action: "let-pass", finding: { id: HIGH, print: prints.get(HIGH) }, file: null, head: repo.head };
      expect(await lastLine(repo)).toMatchObject({ ...decision, actor: "user", name: "Ada", changed_by_me: null, reason: "x".repeat(20) });
      const accepted = await accept(finding(MEDIUM), ORCHESTRATOR);
      expect(accepted.code, said(accepted)).toBe(0);

      const status = await repo.review(["status", "--pr", String(PR)]);
      expect(status.stdout.split("\n"), said(status)).toContain(`VERDICT DECIDED-BY-USER ${repo.head}`);
      expect(status.stdout).not.toContain("VERDICT GO");
      expect(status.code).toBe(0);
      expect(await chainFaults(repo)).toEqual([]);
    });
  });

  it("REQ-068/S-2/AC-5 refuses a decide of anybody else, without a name, or about something that is not refused", async () => {
    await withRefusal(async ({ repo, decide, finding }) => {
      const high = ["--finding", HIGH, "--print", finding(HIGH).print];
      await expectRefusals(repo, [
        ["the orchestrator", "REVIEW_USER_ONLY", () => decide([...high, ...BY_ADA], ORCHESTRATOR)],
        ["no actor", "ACTOR_MISSING", () => decide([...high, ...BY_ADA], NOBODY)],
        ["inside an agent run", "ACTOR_AGENT_RUN", () => decide([...high, ...BY_ADA], AGENT)],
        ["another fingerprint", "REVIEW_PRINT", () => decide(["--finding", HIGH, "--print", finding(MEDIUM).print, ...BY_ADA])],
        ["a name of one character", "REVIEW_DECISION", () => decide([...high, "--name", " A ", "--reason", REASON])],
        ["a reason that is too short", "REVIEW_DECISION", () => decide([...high, "--name", "Ada", "--reason", "Fine by me."])],
        ["a file that was read", "REVIEW_DECISION", () => decide(["--file", GUIDE_FILE, ...BY_ADA])],
        ["one more round before the third", "REVIEW_ROUNDS_USED", () => decide(["--one-more-round", ...BY_ADA])],
      ]);
    });
  });

  it("REQ-068/S-2/AC-5 lets the orchestrator record one more round under its own name, once, after round 3, and pass nothing", async () => {
    await withRefusal(async ({ repo, accept, decide }) => {
      // The finding that is still open after round 3 is a high one.
      const builder = threeRefusals("a1".repeat(20), "d4".repeat(20), repo.head, HIGH_FINDING);
      for (const [name, bytes] of [...builder.files, ["journal.jsonl", builder.text] as const]) await writeFile(join(repo.kept, name), bytes, { mode: 0o600 });
      const more = ["--one-more-round", "--name", "Orchestrator", "--reason", REASON];
      const open = { finding: String(HIGH_FINDING["id"]), print: printOf(HIGH_FINDING) };
      const pass = ["--finding", open.finding, "--print", open.print, ...BY_ADA];
      await expectRefusals(repo, [
        ["a finding, by the orchestrator", "REVIEW_USER_ONLY", () => decide(pass, ORCHESTRATOR)],
        ["a file, by the orchestrator", "REVIEW_USER_ONLY", () => decide(["--file", GUIDE_FILE, ...BY_ADA], ORCHESTRATOR)],
        ["the high one accepted, by the orchestrator", "REVIEW_DECISION", () => accept(open, ORCHESTRATOR)],
        ["the high one accepted, by the user", "REVIEW_DECISION", () => accept(open)],
        ["one more round, inside an agent run", "ACTOR_AGENT_RUN", () => decide(more, { ...ORCHESTRATOR, ...AGENT })],
        ["one more round, by nobody", "ACTOR_MISSING", () => decide(more, NOBODY)],
      ]);
      const allowed = await decide(more, ORCHESTRATOR);
      expect(allowed.code, said(allowed)).toBe(0);
      expect(await lastLine(repo)).toMatchObject({ kind: "decision", action: "one-more-round", head: repo.head, actor: "orchestrator", name: "Orchestrator", reason: REASON });
      expect(await chainFaults(repo)).toEqual([]);
      await expectRefusals(repo, [
        ["a second one, by the orchestrator", "REVIEW_ROUNDS_USED", () => decide(more, ORCHESTRATOR)],
        ["a second one, by the user", "REVIEW_ROUNDS_USED", () => decide(more)],
      ]);
    });
  });

  it("REQ-068/S-2/AC-5 keeps the chain sound when two commands run at the same time", async () => {
    await withRefusal(async ({ repo, accept, decide, finding }) => {
      const { print } = finding(HIGH);
      let written = (await journalLines(repo)).length;
      for (let turn = 0; turn < 4; turn += 1) {
        const both = await Promise.all([accept(finding(MEDIUM)), decide(["--finding", HIGH, "--print", print, ...BY_ADA])]);
        for (const result of both.filter((item) => item.code !== 0)) {
          expect([result.code, /\bREVIEW_BUSY\b/.test(said(result))], said(result)).toEqual([2, true]);
        }
        const done = both.filter((item) => item.code === 0).length;
        expect(done).toBeGreaterThan(0);
        written += done;
        expect((await journalLines(repo)).length).toBe(written);
        expect(await chainFaults(repo)).toEqual([]);
      }

      // Two commands start while a third one takes over the lock of a process that no longer runs.
      const kept = join(repo.records, "pr-8");
      await mkdir(kept, { mode: 0o700 });
      const takeover = await runProgram(process.execPath, [LOCK_TAKEOVER, kept], repo.root);
      expect(takeover.code, said(takeover)).toBe(0);
      expect(JSON.parse(takeover.stdout), "both hold the lock").not.toEqual(["inside", "inside"]);
      expect(await chainFaults({ ...repo, kept })).toEqual([]);
    });
  });
});
