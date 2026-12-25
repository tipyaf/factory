import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionCommand } from "../../../src/check/review-session.ts";
import { conform } from "../../../src/check/review-shape.ts";
import { runReview } from "../../../src/loop/review-run.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { GATES_FILE } from "../../../src/state/records.ts";
import { realGit } from "../../support/failing-git.ts";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";
import { commitOnBranch } from "../../support/integration-commit.ts";
import { COST, saidBy, type SessionSeen } from "../../support/review-claude.ts";
import { edited, reviewSchema, type Json } from "../../support/review-file.ts";
import { linesOf } from "../../support/review-journal.ts";
import { chainFaults, GUIDE_FILE, journalLines, PR, under, type PullRepo } from "../../support/review-records.ts";
import {
  EXTRA_FILE,
  expectNoFolder,
  expectNoVerdict,
  FAILED_CHECK,
  FILES,
  findings,
  gitWithoutSet,
  GUARANTEES,
  journalInShort,
  lastRecord,
  loseObject,
  manyChecks,
  mergeLater,
  MODEL,
  NOTES_FILE,
  OTHER_MODEL,
  PLAN_FILE,
  pushSet,
  READ,
  REPORTED,
  SETTINGS,
  SHEET,
  SOUND,
  triedAll,
  withRun,
} from "../../support/review-run.ts";
import { git } from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

/** A phrase of the description of the pull request, which `withPull` writes. */
const PHRASE = "nothing can break";

const modelsAsked = (sessions: readonly SessionSeen[]): (string | undefined)[] => sessions.map(({ args }) => args[args.indexOf("--model") + 1]);
const byPath = (files: unknown): Map<unknown, Json> => new Map((files as Json[]).map((file) => [file["path"], file]));
const inputOf = (session: SessionSeen | undefined, name: string): Json => JSON.parse(session?.input[name] ?? "null") as Json;

/** The text of every file kept for the pull request. */
async function keptText(repo: PullRepo): Promise<string> {
  const texts: string[] = [];
  for (const name of await under(repo.kept)) texts.push(await readFile(join(repo.kept, name), "utf8"));
  return texts.join("\n");
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("REQ-070/S-2 fx review run", () => {
  it("REQ-070/S-2/AC-1 goes on with a cut review in the same round, and records the two sessions as one review", async () => {
    const { guide, notes } = findings();
    const list = GUARANTEES.slice(0, 1);
    const unsure: Json = { read: "reviewed", result: "seen_not_reported", seen: "The plan may be stale." };
    const first = { guarantees: list, files: { [GUIDE_FILE]: REPORTED, [PLAN_FILE]: unsure }, review: { ...triedAll(list), findings: [guide] }, end: "cut" } as const;
    const second = { files: { [NOTES_FILE]: REPORTED, [EXTRA_FILE]: READ, [PLAN_FILE]: READ }, review: { ...triedAll(list), findings: [notes] }, end: "finished" } as const;
    await withRun({ acts: [first, second] }, async (repo) => {
      const outcome = await repo.start();
      expect(outcome.code, outcome.said).toBe(1);

      const sessions = await repo.sessions();
      expect(sessions).toHaveLength(2);
      const [one, two] = sessions;
      // Each attempt is in the journal before its session starts.
      expect(sessions.map(({ journal }) => linesOf(journal).map((line) => [line["kind"], line["round"], line["attempt"]]))).toEqual([
        [["attempt", 1, 1]],
        [["attempt", 1, 1], ["attempt-end", 1, 1], ["attempt", 1, 2]],
      ]);
      expect([one?.described, Object.keys(one?.input ?? {}).includes("joined.json")]).toEqual([true, false]);

      const left = inputOf(two, "left.json");
      expect([[...(left["files"] as string[])].sort(), left["rest"]]).toEqual([[EXTRA_FILE, NOTES_FILE].sort(), ["end"]]);
      const joined = inputOf(two, "joined.json");
      expect(joined["findings"]).toEqual([guide]);
      expect(byPath(joined["files"]).get(PLAN_FILE)).toEqual({ path: PLAN_FILE, ...unsure });
      expect(inputOf(two, "guarantees-kept.json")).toEqual(list);
      expect(two?.input["description.md"]).toContain(PHRASE);
      const given = byPath(two?.findings["files"]);
      expect([...given.keys()].sort()).toEqual([...FILES].sort());
      for (const path of [GUIDE_FILE, PLAN_FILE]) expect(given.get(path)).toEqual({ path, read: "not_reviewed", why: "read by an earlier session" });
      const envelope = inputOf(two, "envelope.json");
      expect(envelope).toMatchObject({ round: 1, attempt: 2, model: MODEL, effort: "high", mode: "one", limit_minutes: 45 });
      expect([...(envelope["files_to_cover"] as string[])].sort()).toEqual([...FILES].sort());

      expect(await journalInShort(repo)).toEqual(["attempt 1 1", "attempt-end 1 1 unfinished", "attempt 1 2", "attempt-end 1 2 finished", "record 1 2"]);
      expect(await chainFaults(repo)).toEqual([]);
      const record = await lastRecord(repo);
      expect(conform(reviewSchema(), "record", record)).toEqual({ value: record });
      expect(record).toMatchObject({ envelope, made_by: "run", model: MODEL, replays: [] });
      expect(record["sessions"]).toMatchObject([
        { pass: 1, attempt: 1, state: "unfinished", model: MODEL },
        { pass: 1, attempt: 2, state: "finished", cost_usd: COST, model: MODEL },
      ]);
      const review = record["review"] as Json;
      expect(review["findings"]).toEqual([guide, { ...notes, id: "R1-2" }]);
      expect(byPath(review["files"])).toEqual(
        new Map([[GUIDE_FILE, REPORTED], [NOTES_FILE, REPORTED], [PLAN_FILE, unsure], [EXTRA_FILE, READ]].map(([path, entry]) => [path, { path, ...(entry as Json) }])),
      );
      const reasons = { verdict: "NO-GO", blocking: ["R1-1"], to_settle: ["R1-2"], not_covered: [PLAN_FILE], not_seen: [] };
      expect(record["result"]).toMatchObject(reasons);
      expect(outcome.json()).toMatchObject({ result: reasons, stopped: null });
    });
  });

  it("REQ-070/S-2/AC-2 tries a declined review once with the other model, then stops without a verdict", async () => {
    await withRun({ acts: [{ end: "declined" }] }, async (repo) => {
      const outcome = await repo.start();
      await expectNoVerdict(repo, outcome);
      expect(outcome.json()).toMatchObject({ result: null, cost_usd: 2 * COST });
      expect(outcome.json()["stopped"]).toMatch(/\S/);
      expect(modelsAsked(await repo.sessions())).toEqual([MODEL, OTHER_MODEL]);
      expect(await journalInShort(repo)).toEqual(["attempt 1 1", "attempt-end 1 1 declined", "attempt 1 2", "attempt-end 1 2 declined"]);
      const ends = (await journalLines(repo)).filter((line) => line["kind"] === "attempt-end");
      expect(ends.map((line) => [line["cost_usd"], line["model"]])).toEqual([[COST, MODEL], [COST, OTHER_MODEL]]);
      // The log of an attempt that gave nothing is kept too.
      const kept = await keptText(repo);
      for (const number of [1, 2]) expect(kept).toContain(saidBy(number));
    });
  });

  it("REQ-070/S-2/AC-2 records nothing after a refusal, whatever the attempts before gave, and uses no round", async () => {
    await withRun({ acts: [{ files: { [GUIDE_FILE]: READ, [NOTES_FILE]: READ }, end: "cut" }, { end: "declined" }] }, async (repo) => {
      await expectNoVerdict(repo, await repo.start());
      expect(modelsAsked(await repo.sessions())).toEqual([MODEL, MODEL, OTHER_MODEL]);
      const before = await journalInShort(repo);
      expect(before.filter((line) => line.startsWith("attempt "))).toEqual(["attempt 1 1", "attempt 1 2", "attempt 1 3"]);

      await expectNoVerdict(repo, await repo.start());
      // The next run counts its own attempts: it has the other model again.
      expect((await journalInShort(repo)).slice(before.length)).toEqual(["attempt 1 4", "attempt-end 1 4 declined", "attempt 1 5", "attempt-end 1 5 declined"]);
      expect(await chainFaults(repo)).toEqual([]);
    });
  });

  it("REQ-070/S-2/AC-2 records a NO-GO that names the file that three cut sessions left", async () => {
    const acts = [GUIDE_FILE, NOTES_FILE, PLAN_FILE].map((path) => ({ files: { [path]: READ }, end: "cut" }) as const);
    await withRun({ acts }, async (repo) => {
      const outcome = await repo.start();
      expect(outcome.code, outcome.said).toBe(1);
      expect(await repo.sessions()).toHaveLength(3);
      const { result, sessions, made_by: maker, envelope } = await lastRecord(repo);
      expect(result).toMatchObject({ verdict: "NO-GO" });
      const uncovered = (result as Json)["not_covered"] as string[];
      expect(FILES.filter((path) => uncovered.includes(path))).toEqual([EXTRA_FILE]);
      expect((sessions as Json[]).map(({ attempt, state }) => [attempt, state])).toEqual([[1, "unfinished"], [2, "unfinished"], [3, "unfinished"]]);
      expect([maker, envelope]).toMatchObject(["run", { round: 1, attempt: 3 }]);
    });
    // Another command that writes for a moment at the end of a session does not lose the review.
    await withRun({ acts: [SOUND], fault: "busy" }, async (repo) => {
      const outcome = await repo.start();
      expect(await journalInShort(repo), outcome.said).toEqual(["attempt 1 1", "attempt-end 1 1 finished", "record 1 1"]);
      expect(outcome.code, outcome.said).toBe(0);
    });
  });

  it("REQ-070/S-2/AC-2 gives the problems of a finished file that cannot be used, and starts no other session", async () => {
    const wrong = edited(findings().guide, "where[0].quote", "Halve no number at all.");
    await withRun({ acts: [{ ...SOUND, files: { ...SOUND.files, [GUIDE_FILE]: REPORTED }, review: { ...SOUND.review, findings: [wrong] } }] }, async (repo) => {
      await expectNoVerdict(repo, await repo.start(), "REVIEW_QUOTE");
      expect(await repo.sessions()).toHaveLength(1);
      expect(await journalInShort(repo)).toEqual(["attempt 1 1", "attempt-end 1 1 finished"]);
    });
  });

  it("REQ-070/S-2/AC-2 gives the problems of a finished file that names a path no file can have, and ends its attempt", async () => {
    const wrong = edited(findings().guide, "where[0].file", "docs/\0guide.md");
    await withRun({ acts: [{ ...SOUND, files: { ...SOUND.files, [GUIDE_FILE]: REPORTED }, review: { ...SOUND.review, findings: [wrong] } }] }, async (repo) => {
      const outcome = await repo.start();
      expect(await journalInShort(repo), outcome.said).toEqual(["attempt 1 1", "attempt-end 1 1 finished"]);
      await expectNoVerdict(repo, outcome);
      expect((outcome.json()["problems"] as Problem[]).map(({ code }) => code)).toContain("REVIEW_QUOTE");
    });
  });

  it("REQ-070/S-2/AC-2 ends a session and what it started after its minutes, and stops before the total is passed", async () => {
    await withRun({ acts: [{ end: "hang" }], settings: { ...SETTINGS, minutes: 0.1, total_usd: 5 } }, async (repo) => {
      const outcome = await repo.start();
      await expectNoVerdict(repo, outcome);
      expect(outcome.json()["stopped"]).toMatch(/\S/);
      const [session, ...others] = await repo.sessions();
      expect(others).toEqual([]);
      const pids = session?.pids ?? [];
      expect(pids).toHaveLength(2);
      for (let left = 50; left > 0 && pids.some(isRunning); left -= 1) await wait(100);
      expect(pids.filter(isRunning)).toEqual([]);
      expect(await journalInShort(repo)).toEqual(["attempt 1 1", "attempt-end 1 1 unfinished"]);
      await expectNoFolder(repo);
    });
  });

  it("REQ-070/S-2/AC-3 shows the session a bare clone, the description after its guarantees only, and a lint that runs alone", async () => {
    const wrong = { findings: [edited(findings().guide, "where[0].quote", "Halve no number at all.")] };
    await withRun({ acts: [{ ...SOUND, phrase: PHRASE, guarantees: GUARANTEES, lint: wrong }] }, async (repo) => {
      const { root, path } = repo;
      const sheet = await pushSet(repo);
      const subject = "halve the notes with";
      const head = await commitOnBranch(path("author"), { [NOTES_FILE]: "# Notes\nHalve an even number, then an odd one.\n" }, "change", `${subject} ${GITHUB_SECRET}`);
      await git(["push", "-q", "origin", "change", `change:refs/pull/${String(PR)}/head`], path("author"));
      await repo.pull({ headRefOid: head });
      await manyChecks(repo);
      const outcome = await repo.start({ head });
      expect(outcome.code, outcome.said).toBe(0);
      expect(outcome.json()).toMatchObject({ result: { verdict: "GO" } });

      const [session, ...others] = await repo.sessions();
      if (session === undefined) throw new Error("no session started");
      expect(others).toEqual([]);
      const { args, env, folder, clone } = session;
      expect([clone?.refs, clone?.remotes]).toEqual(["", ""]);
      expect(clone?.commits.split("\n")).toEqual([head, await git(["merge-base", "origin/main", head], root)].sort());
      expect(clone?.objects).not.toContain(sheet);

      // Nowhere at the start nor after a list that is not valid, then in one file.
      expect(session.phrase).toEqual([[], [], ["input/description.md"]]);
      const calls = await repo.calls();
      const withPhrase = calls.filter((call) => JSON.stringify(call).includes(PHRASE));
      expect(withPhrase.map((call) => ("files" in call ? Object.keys(call.files).map((name) => basename(name)) : call.args))).toEqual([["description.md"]]);

      const paths = { repo: join(folder, "repo"), input: join(folder, "input"), cwd: join(folder, "cwd"), tmp: join(folder, "tmp"), home: env["HOME"] ?? "" };
      const command = sessionCommand({ model: MODEL, effort: "high", session_usd: 5 }, paths);
      expect(args).toEqual(command.args);
      expect(env).toMatchObject(command.env);
      expect(Object.keys(env).filter((name) => /^(GH_|FX_)/.test(name))).toEqual([]);

      const facts = session.input["facts.json"] ?? "";
      expect(facts).toContain(subject);
      expect(facts).not.toContain(GITHUB_SECRET);
      // The checks of the head are all there, also after the first page of GitHub.
      expect.soft(facts).toContain(FAILED_CHECK);

      const [sound, refused] = session.lint ?? [];
      expect(sound?.kernel).toMatchObject({ code: 0, stdout: "valid, 0 files not reviewed\n" });
      expect(refused?.kernel.code).not.toBe(0);
      expect(refused?.kernel.stdout).toMatch(/\bREVIEW_QUOTE\b/);
      for (const lint of [sound, refused]) expect([lint?.session.code, lint?.session.stdout], lint?.session.stderr).toEqual([lint?.kernel.code, lint?.kernel.stdout]);
      expect(session.fx).not.toContain(repoRoot);
      await expectNoFolder(repo);
    });
    // The clone holds the merge base that the session is told, also when `main` moves while the box is prepared.
    await withRun({ acts: [{ ...SOUND, phrase: PHRASE }], fault: "moved" }, async (repo) => {
      const before = await git(["rev-parse", "main"], repo.path("origin.git"));
      await mergeLater(repo);
      await repo.start();
      expect(await git(["rev-parse", "main"], repo.path("origin.git"))).not.toBe(before);
      for (const session of await repo.sessions()) expect(session.clone?.commits.split("\n")).toContain(inputOf(session, "envelope.json")["merge_base"]);
    });
  });

  it("REQ-070/S-2/AC-3 starts no session when the clone holds one object of the fixed set", async () => {
    await withRun({ acts: [SOUND] }, async (repo) => {
      await pushSet(repo);
      // The change holds the content of a sheet under another name, so the clone has the same object.
      const head = await repo.push("change", { [EXTRA_FILE]: SHEET });
      await expectNoVerdict(repo, await repo.start({ head }), "REVIEW_SET_PRESENT");
      expect(await repo.sessions()).toEqual([]);
      await expectNoFolder(repo);
    });
  });

  it("REQ-070/S-2/AC-3 gives no verdict for a final file that leaves out a guarantee of the list", async () => {
    await withRun({ acts: [{ ...SOUND, guarantees: GUARANTEES, review: triedAll(GUARANTEES.slice(0, 1)) }] }, async (repo) => {
      const outcome = await repo.start();
      await expectNoVerdict(repo, outcome, "REVIEW_GUARANTEE");
      expect(outcome.said).toContain(GUARANTEES[1]);
      expect((await repo.sessions()).map(({ described }) => described)).toEqual([true]);
      await expectNoFolder(repo);
    });
  });

  it("REQ-070/S-2/AC-3 starts no session when the remote does not answer for the fixed set, or its fetch fails", async () => {
    for (const fault of ["no answer", "no fetch"]) {
      await withRun({ acts: [SOUND] }, async (repo) => {
        const sheet = await pushSet(repo);
        const env = fault === "no answer" ? await gitWithoutSet(repo, realGit()) : {};
        if (fault === "no fetch") await loseObject(repo, sheet);
        await expectNoVerdict(repo, await repo.start({ env }), "REVIEW_GIT");
        expect(await repo.sessions(), fault).toEqual([]);
        expect((await under(repo.path(""))).filter((name) => /(^|\/)input\/bin(\/|$)/.test(name)), fault).toEqual([]);
        expect(await under(repo.path("box")), fault).toEqual([]);
      });
    }
  });

  it("REQ-070/S-2/AC-3 removes the folder of the review when the command is stopped by a signal", async () => {
    await withRun({ acts: [{ meanwhile: "stop", end: "finished" }] }, async (repo) => {
      const outcome = await repo.start();
      expect(outcome.code, outcome.said).not.toBe(0);
      const [session] = await repo.sessions();
      expect(session?.folder).toMatch(/^\/./);
      await expectNoFolder(repo);
      expect((await journalInShort(repo)).filter((line) => line.startsWith("record"))).toEqual([]);
    });
    // Nor does a description that was on its way when the connection failed bring the folder back.
    await withRun({ acts: [{ guarantees: GUARANTEES, end: "gone" }], fault: "dropped" }, async (repo) => {
      await expectNoVerdict(repo, await repo.start());
      expect((await repo.calls()).filter((call) => "files" in call && "description.md" in call.files)).not.toEqual([]);
      await expectNoFolder(repo);
    });
  });

  it("REQ-070/S-2/AC-3 removes the folder at the second try, without a word", async () => {
    await withRun({ acts: [SOUND], fault: "kept once" }, async (repo) => {
      const outcome = await repo.start();
      expect(outcome.code, outcome.said).toBe(0);
      await expectNoFolder(repo);
      expect(outcome.json()).toMatchObject({ result: { verdict: "GO" }, problems: [] });
    });
  });

  it("REQ-070/S-2/AC-3 says which folder stays in the box, with a verdict, without one and after a signal", async () => {
    for (const [name, act, code, verdict] of [
      ["a verdict", SOUND, 0, "GO"],
      ["a refusal", { end: "declined" }, 2, undefined],
      ["a signal", { meanwhile: "stop", end: "finished" }, 2, undefined],
    ] as const) {
      // Nothing kills the session after the signal, for the script that does it fails too: it ends after its minutes.
      await withRun({ acts: [act], settings: { ...SETTINGS, minutes: 0.25 }, fault: "kept" }, async (repo) => {
        const outcome = await repo.start();
        const folders = [...new Set((await repo.sessions()).map(({ folder }) => folder))];
        // The temporary folder of the test is removed after it, also what the session could not write in.
        for (const folder of folders) await run("chmod", ["-R", "u+rwX", folder], repo.root);
        expect(outcome.code, `${name}: ${outcome.said}`).toBe(code);
        const { problems, result } = outcome.json() as { readonly problems?: readonly Problem[]; readonly result: Json | null };
        expect(result?.["verdict"], name).toBe(verdict);
        const left = (problems ?? []).filter((item) => item.code === "REVIEW_LEFT").map(({ message }) => message);
        expect(folders, name).not.toEqual([]);
        expect(left, name).toEqual(folders.map((folder) => `the folder ${folder} of the review stays in the box; remove it by hand`));
      });
    }
  });

  it("REQ-070/S-2/AC-4 starts nothing inside an agent run, nor without settings on main", async () => {
    for (const [settings, env, code] of [
      [SETTINGS, { FX_AGENT_RUN: "1" }, "ACTOR_AGENT_RUN"],
      [null, {}, "REVIEW_SETTINGS"],
    ] as const) {
      await withRun({ acts: [SOUND], settings }, async (repo) => {
        const outcome = await repo.start({ env });
        expect(outcome.said).toMatch(new RegExp(`\\b${code}\\b`));
        if (code === "REVIEW_SETTINGS") expect(outcome.code, outcome.said).toBe(2);
        else expect(outcome.code, outcome.said).not.toBe(0);
        // Nothing is prepared, not even a folder in the box.
        expect([await repo.sessions(), await repo.calls(), await under(repo.records)], code).toEqual([[], [], []]);
      });
    }
  });

  it("REQ-070/S-2/AC-4 ends the attempt as failed when the box does not answer", async () => {
    await withRun({ acts: [SOUND], closed: true }, async (repo) => {
      await expectNoVerdict(repo, await repo.start());
      expect(await repo.sessions()).toEqual([]);
      expect(await journalInShort(repo)).toEqual(["attempt 1 1", "attempt-end 1 1 failed"]);
      expect((await journalLines(repo)).at(-1)).toMatchObject({ cost_usd: 0, model: null });
    });
    // A session that ran before the box was lost keeps its cost, its model and its log.
    await withRun({ acts: [SOUND], fault: "lost" }, async (repo) => {
      await expectNoVerdict(repo, await repo.start());
      expect(await repo.sessions()).toHaveLength(1);
      const end = (await journalLines(repo)).find((line) => line["kind"] === "attempt-end");
      expect.soft(end).toMatchObject({ attempt: 1, cost_usd: COST, model: MODEL });
      expect((await keptText(repo)).includes(saidBy(1)), "the log of the session is kept").toBe(true);
    });
  });

  it("REQ-070/S-2/AC-4 reviews a head whose gate records have a bad line, and leaves out only that fact", async () => {
    for (const [line, code, broken] of [["<<<<<<< HEAD", 1, [GATES_FILE]], ["{}", 0, []]] as const) {
      await withRun({ acts: [SOUND] }, async (repo) => {
        const head = await repo.push("change", { [GATES_FILE]: `${line}\n` });
        const outcome = await repo.start({ head });
        const [session, ...others] = await repo.sessions();
        expect(session, `${line}: ${outcome.said}`).toBeDefined();
        expect(others).toEqual([]);
        const fact = (inputOf(session, "facts.json")["facts"] as Json[]).find(({ name }) => name === "gate records");
        expect(fact, line).toMatchObject({ value: null, absent: `${GATES_FILE} of the head has a line that is not a gate record` });
        expect(outcome.code, outcome.said).toBe(code);
        const result = (await lastRecord(repo))["result"] as Json;
        expect((result["records_broken"] as Json[]).map(({ path }) => path), line).toEqual(broken);
      });
    }
  });

  it("REQ-070/S-2/AC-4 records nothing for a head that moved during the session", async () => {
    await withRun({ acts: [{ ...SOUND, meanwhile: "head" }] }, async (repo) => {
      await expectNoVerdict(repo, await repo.start(), "REVIEW_PULL");
      expect(await repo.sessions()).toHaveLength(1);
    });
  });

  it("REQ-070/S-2/AC-4 lets another command write during the session, and records nothing after its attempt", async () => {
    await withRun({ acts: [{ ...SOUND, meanwhile: "attempt" }] }, async (repo) => {
      const outcome = await repo.start();
      const [session, ...others] = await repo.sessions();
      expect(others).toEqual([]);
      expect(session?.prepared?.code, JSON.stringify(session?.prepared)).toBe(0);
      expect(await journalInShort(repo)).toEqual(expect.arrayContaining(["attempt 1 1", "attempt 1 2"]));
      await expectNoVerdict(repo, outcome, "REVIEW_ATTEMPT");
    });
  });

  it("REQ-070/S-2/AC-4 refuses another mode than one before any session", async () => {
    await withRun({ acts: [SOUND] }, async (repo) => {
      vi.stubEnv("FX_AGENT_RUN", undefined);
      vi.stubEnv("FX_ACTOR", "user");
      vi.stubEnv("FX_REVIEW_RECORDS", repo.records);
      vi.stubEnv("FX_GH_BIN", repo.path("gh"));
      const started = vi.fn(() => Promise.reject(new Error("the box may not be reached")));
      const ports: object = { claude: repo.path("claude"), now: () => new Date(), run: started, put: started, get: started, replay: started };
      const { model, effort, minutes, session_usd: session, total_usd: total } = SETTINGS;
      for (const mode of ["second-pass", "joined"]) {
        const input: object = { target: { pr: PR, head: repo.head }, model, effort, mode, limits: { minutes, session_usd: session, total_usd: total, other_model: OTHER_MODEL } };
        const outcome = await runReview(repo.root, input as Parameters<typeof runReview>[1], ports as Parameters<typeof runReview>[2]);
        expect(outcome.problems.map((item: Problem) => item.code), mode).toEqual(["REVIEW_MODE"]);
        expect(outcome, mode).toMatchObject({ record: null, sessions: [], cost_usd: 0 });
      }
      expect(started).not.toHaveBeenCalled();
    });
  });

  it("REQ-070/S-2/AC-1 accepts a session that does all that is left after a cut one that gave its guarantees and no file", async () => {
    const first = { guarantees: GUARANTEES, review: triedAll(GUARANTEES), end: "cut" } as const;
    const second = { files: SOUND.files ?? {}, asked: triedAll(GUARANTEES), end: "finished" } as const;
    await withRun({ acts: [first, second] }, async (repo) => {
      const outcome = await repo.start();
      const sessions = await repo.sessions();
      expect(sessions).toHaveLength(2);
      expect([...(inputOf(sessions[1], "left.json")["files"] as string[])].sort()).toEqual([...FILES].sort());
      expect(outcome.code, outcome.said).toBe(0);
      expect((await lastRecord(repo))["review"]).toMatchObject(triedAll(GUARANTEES));
    });
  });
});
