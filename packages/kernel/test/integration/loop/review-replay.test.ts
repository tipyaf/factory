import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conform } from "../../../src/check/review-shape.ts";
import { replayProofs, runReview } from "../../../src/loop/review-run.ts";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";
import { commitOnBranch } from "../../support/integration-commit.ts";
import type { Act, SessionSeen } from "../../support/review-claude.ts";
import { reviewSchema, type Json } from "../../support/review-file.ts";
import { sha256 } from "../../support/review-journal.ts";
import { about, chainFaults, checkArgs, CODE_FILE, CODE_TEXT, GUIDE_FILE, journalLines, outOf, PR, prepareArgs, printsOf, said, TITLE, type PullRepo } from "../../support/review-records.ts";
import {
  expectNoFolder,
  expectNoVerdict,
  findings,
  GUARANTEES,
  journalInShort,
  lastRecord,
  MODEL,
  NOTES_FILE,
  OTHER_MODEL,
  proofsAsked,
  READ,
  REPORTED,
  SETTINGS,
  SOUND,
  triedAll,
  withRun,
  type RunRepo,
} from "../../support/review-run.ts";
import { git } from "../../support/story-repo.ts";

const DEFECT = "Halve every number, whole or not.";
const FIX = "Halve every number that is even.";
const OTHER_LINE = "Ask before you halve a number.";
const guide = (...lines: readonly string[]): Readonly<Record<string, string>> => ({ [GUIDE_FILE]: `# Guide\n${lines.join("\n")}\n` });

const REPAIR = `echo "# Guide" > ${GUIDE_FILE}`;
/** It fails while the defect is there. It prints much, then a secret that its own text does not hold. */
const COMMAND = `seq 1 3000; printf '%s_%s\\n' ${GITHUB_SECRET.split("_").join(" ")}; ! grep -q "whole or not" ${GUIDE_FILE}`;
const SOUND_PROOF: Json = { command: COMMAND, exit: 1, output: "", harmless: { after: REPAIR } };
/** Its harmless state is the merge base. */
const BASE_PROOF: Json = { command: `! grep -q "whole or not" ${GUIDE_FILE}`, exit: 1, output: "", harmless: { on: "base" } };
const FALSE_PROOF: Json = { command: "false", exit: 1, output: "", harmless: { after: REPAIR } };

/** Round 1: the high finding `R1-1` on the guide, with this proof. */
const finds = (proof: Json): Act => ({ files: { ...SOUND.files, [GUIDE_FILE]: REPORTED }, review: { ...SOUND.review, findings: [{ ...findings().guide, proof }] }, end: "finished" });
/** Round 2: nothing new, and this recheck of `R1-1`. */
const rechecks = (recheck: Json): Act => ({ ...SOUND, review: { ...SOUND.review, rechecks: [{ id: "R1-1", evidence: "The guide says it.", ...recheck }], missed_low: [] } });
const closes = (line: number, quote: string): Act => ({ ...rechecks({ result: "closed", where: { file: GUIDE_FILE, line, quote } }), lint: {} });

/** Answers `R1-1` for `head`; returns its fingerprint. */
async function answer(repo: PullRepo, head: string, fields: Json): Promise<string> {
  const print = (await printsOf(repo)).get("R1-1") ?? "";
  expect(print).toMatch(/^[0-9a-f]{64}$/);
  await writeFile(repo.path("given/answers.json"), JSON.stringify({ format: 1, answers: [{ id: "R1-1", print, ...fields }] }));
  await repo.answered(["answer", ...about(head), "--file", repo.path("given/answers.json")]);
  return print;
}
const corrected = (repo: PullRepo, head: string): Promise<string> => answer(repo, head, { answer: "corrected", commit: head, changed: "The line says what the source does." });

const given = (session: SessionSeen | undefined, name: string): Json[] => JSON.parse(session?.input[name] ?? "null") as Json[];
const records = async (repo: PullRepo): Promise<string[]> => (await journalInShort(repo)).filter((line) => line.startsWith("record"));

/** Gives the pull request a tip that does not hold its earlier commits, as a forced push does. */
async function leaveOut(repo: PullRepo): Promise<string> {
  const author = repo.path("author");
  await git(["branch", "rewritten", "main"], author);
  const tip = await commitOnBranch(author, guide(DEFECT), "rewritten");
  await git(["push", "-q", "origin", `+rewritten:refs/pull/${String(PR)}/head`], author);
  await repo.pull({ headRefOid: tip });
  return tip;
}

/** A trial on the head of the pull request, which `move` changes at the end of the session. */
async function trialMoved(repo: RunRepo, move: (repo: PullRepo) => Promise<string>): ReturnType<typeof runReview> {
  const { root, head } = repo;
  await git(["fetch", "-q", "origin", `refs/pull/${String(PR)}/head`], root);
  const main = await git(["rev-parse", "origin/main"], root);
  vi.stubEnv("FX_REVIEW_RECORDS", repo.records);
  vi.stubEnv("FX_GH_BIN", repo.path("gh"));
  const ports = repo.ports() as Parameters<typeof runReview>[2];
  const run: typeof ports.run = async (script, args, seconds) => {
    const ran = await ports.run(script, args, seconds);
    if (args.includes(ports.claude)) await move(repo);
    return ran;
  };
  const { model, effort, minutes, session_usd: session, total_usd: total } = SETTINGS;
  const limits = { minutes, session_usd: session, total_usd: total, other_model: OTHER_MODEL };
  const target = { trial: { main, head, text: main, title: TITLE, description: "Four documents.", from: { pr: PR } } };
  const input: object = { target, model, effort, mode: "one", limits };
  return runReview(root, input as Parameters<typeof runReview>[1], { ...ports, run });
}

beforeEach(() => {
  vi.stubEnv("FX_AGENT_RUN", undefined);
  vi.stubEnv("FX_ACTOR", "user");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("REQ-070/S-3 fx review run believes the runs only", () => {
  it("REQ-070/S-3/AC-4 closes a finding when its proof is gone on the new head, and not for the sentence closed on another change", async () => {
    await withRun({ acts: [finds(SOUND_PROOF), closes(3, OTHER_LINE), closes(2, FIX)] }, async (repo) => {
      const refused = await repo.start();
      expect(refused.code, refused.said).toBe(1);
      const first = await lastRecord(repo);
      expect(conform(reviewSchema(), "record", first)).toEqual({ value: first });
      expect(first).toMatchObject({ envelope: { replays_sha256: null, since_sha256: null }, open: [{ finding: { id: "R1-1", status: "confirmed" }, result: "new" }] });
      const written = { id: "R1-1", head: repo.head, purpose: "finding", on_head: { result: "still there", exit: 1 }, on_other: { result: "gone", exit: 0 }, accepted: true };
      expect(first["replays"]).toMatchObject([written]);
      const outputs = (first["replays"] as { on_head: { output: string }; on_other: { output: string } }[]).flatMap((entry) => [entry.on_head.output, entry.on_other.output]);
      for (const output of outputs) {
        expect(output).toMatch(/\b3000\b/);
        expect(output.length).toBeLessThanOrEqual(2000);
        expect(output).not.toContain(GITHUB_SECRET);
      }

      // A correction that changes another line only.
      const other = await repo.push("change", guide(DEFECT, OTHER_LINE));
      const print = await corrected(repo, other);
      const kept = await repo.start({ head: other });
      expect(kept.code, kept.said).toBe(2);
      expect(kept.said).toMatch(/\bREVIEW_CLOSE\b/);
      expect(await records(repo)).toEqual(["record 1 1"]);
      const [, second] = await repo.sessions();
      const still = { id: "R1-1", print, head: other, purpose: "correction", on_head: { result: "still there", exit: 1 }, on_other: null, accepted: false };
      expect(given(second, "replays.json")).toMatchObject([{ ...written, print }, still]);
      expect(given(second, "since.json")).toEqual([{ id: "R1-1", head: repo.head, commits: [other], files: [GUIDE_FILE] }]);
      for (const lint of [second?.lint?.[0]?.session, second?.lint?.[0]?.kernel]) {
        expect(lint?.code, lint?.stderr).not.toBe(0);
        expect(lint?.stdout).toMatch(/\bREVIEW_CLOSE\b/);
      }

      // A correction of the defect; a round by hand runs no proof, so it cannot close the finding.
      const head = await repo.push("change", guide(FIX));
      await corrected(repo, head);
      const asked = (await proofsAsked(repo)).length;
      const prepared = await repo.review(await prepareArgs(repo, head, "hand"));
      expect(prepared.code, said(prepared)).toBe(0);
      const inputs = async (name: string): Promise<Json> => JSON.parse(await readFile(join(outOf(repo, "hand"), name), "utf8")) as Json;
      expect(await inputs("replays.json")).toEqual(first["replays"]);
      const start = await inputs("start.json");
      const file = { ...start, ...closes(2, FIX).review, summary: "The guide is corrected.", files: (start["files"] as Json[]).map(({ path }) => ({ path, ...READ })) };
      const byHand = await repo.review(await checkArgs(repo, head, "hand", file));
      expect(byHand.code, said(byHand)).toBe(2);
      expect(said(byHand)).toMatch(/\bREVIEW_CLOSE\b/);
      expect(await proofsAsked(repo)).toHaveLength(asked);

      const passed = await repo.start({ head });
      expect(passed.code, passed.said).toBe(0);
      expect(passed.json()).toMatchObject({ result: { verdict: "GO" } });
      const third = (await repo.sessions())[2];
      const gone = { id: "R1-1", print, head, purpose: "correction", on_head: { result: "gone", exit: 0 }, on_other: null, accepted: true };
      expect(given(third, "replays.json")).toMatchObject([{ ...written, print }, gone]);
      const [since, ...none] = given(third, "since.json");
      expect(none).toEqual([]);
      expect({ ...since, commits: [...(since?.["commits"] as string[])].sort() }).toEqual({ id: "R1-1", head: repo.head, commits: [other, head].sort(), files: [GUIDE_FILE] });
      for (const lint of [third?.lint?.[0]?.session, third?.lint?.[0]?.kernel]) expect(lint?.code, `${lint?.stdout ?? ""}${lint?.stderr ?? ""}`).toBe(0);

      expect(await records(repo)).toEqual(["record 1 1", "record 2 3"]);
      const last = await lastRecord(repo);
      expect(conform(reviewSchema(), "record", last)).toEqual({ value: last });
      expect(last).toMatchObject({ open: [], replays: [gone] });
      expect(last["replays"]).toHaveLength(1);
      const prints = { replays_sha256: sha256(third?.input["replays.json"] ?? ""), since_sha256: sha256(third?.input["since.json"] ?? "") };
      expect(last["envelope"]).toMatchObject(prints);
      expect(await chainFaults(repo)).toEqual([]);
      await expectNoFolder(repo);

      // This head has its GO: a refusal of the journal, and no failure of the run.
      const done = await repo.start({ head });
      expect(done.code, done.said).toBe(1);
      expect(done.said).toMatch(/\bREVIEW_DONE\b/);
      expect(await repo.sessions()).toHaveLength(3);
    });
  });

  it("REQ-070/S-3/AC-4 still installs the dependencies for the proofs when the only code file was put back", async () => {
    const reads = (act: Act): Act => ({ ...act, files: { ...act.files, [CODE_FILE]: READ } });
    await withRun({ acts: [reads(finds(SOUND_PROOF)), { ...reads(closes(2, FIX)), correction: true }] }, async (repo) => {
      const coded = await repo.push("change", { [CODE_FILE]: `${CODE_TEXT}// One line more.\n` });
      const refused = await repo.start({ head: coded });
      expect(refused.code, refused.said).toBe(1);
      expect(await lastRecord(repo)).toMatchObject({ envelope: { review_kind: "code" }, model: OTHER_MODEL });

      const head = await repo.push("change", { ...guide(FIX), [CODE_FILE]: CODE_TEXT });
      await corrected(repo, head);
      const passed = await repo.start({ head });
      expect(passed.code, passed.said).toBe(0);
      const last = await lastRecord(repo);
      expect(last).toMatchObject({ envelope: { review_kind: "documents" }, model: MODEL, replays: [{ id: "R1-1", purpose: "correction", accepted: true }] });
      expect((last["envelope"] as Json)["changed_files"]).toContainEqual({ path: CODE_FILE, kind: "code", change: "reverted" });
      // The session of a review of documents has no installed copy: this one is of the proofs.
      expect((await repo.calls()).filter((call) => "args" in call && call.args[1] === "installed" && call.args[2] === head)).toHaveLength(1);
    });
  });

  it("REQ-070/S-3/AC-4 makes a finding plausible when its proof is refused, but not when the box fails at the proofs, and records nothing when a signal stops them", async () => {
    const ran = { purpose: "finding", on_head: { result: "still there" }, on_other: { result: "still there" }, accepted: false };
    for (const [fault, status, replays] of [
      [null, "plausible", [ran]],
      ["no proofs", "confirmed", []],
    ] as const) {
      await withRun({ acts: [finds(FALSE_PROOF), closes(2, FIX)] }, async (repo) => {
        const outcome = await repo.start({ fault });
        expect(outcome.code, outcome.said).toBe(1);
        const record = await lastRecord(repo);
        expect(record).toMatchObject({ result: { verdict: "NO-GO", blocking: ["R1-1"] }, open: [{ finding: { id: "R1-1", status }, since: 1 }], replays });
        expect(record["replays"]).toHaveLength(replays.length);
        // The text of the reviewer stays as it was.
        expect((record["review"] as Json)["findings"]).toEqual([{ ...findings().guide, proof: FALSE_PROOF }]);
        const asked = await proofsAsked(repo);
        expect(asked).toContainEqual({ command: "false", state: "head" });

        const head = await repo.push("change", guide(FIX));
        const print = await corrected(repo, head);
        const next = await repo.start({ head, fault: null });
        const entry = { ...ran, id: "R1-1", print, head: repo.head };
        expect(given((await repo.sessions())[1], "replays.json"), status).toMatchObject([entry]);
        // Its proof was refused, so the line that changed closes it, and the proof has no run on the new head.
        expect(next.code, next.said).toBe(0);
        const last = await lastRecord(repo);
        expect(last).toMatchObject({ open: [], replays: fault === null ? [] : [entry] });
        expect(last["replays"]).toHaveLength(fault === null ? 0 : 1);
      });
    }

    // The correction merges `main`: the proof that was never run still has the merge base of the head where it was written.
    await withRun({ acts: [finds(BASE_PROOF), SOUND] }, async (repo) => {
      const outcome = await repo.start({ fault: "no proofs" });
      expect(outcome.code, outcome.said).toBe(1);
      const { merge_base: written } = (await lastRecord(repo))["envelope"] as { merge_base: string };
      await repo.push("main", { "docs/other.md": "# Other\nOf main.\n" });
      await git(["checkout", "-q", "change"], repo.path("author"));
      await git(["merge", "-q", "--no-edit", "main"], repo.path("author"));
      const head = await repo.push("change", guide(FIX));
      expect(await git(["merge-base", "main", head], repo.path("author"))).not.toBe(written);
      await corrected(repo, head);
      const before = (await repo.calls()).length;
      await repo.start({ head, fault: "no proofs" });
      // The first merge base that the box gets in round 2 is the one of the old head.
      const bases = (await repo.calls()).slice(before).flatMap((call) => ("files" in call && call.files["base"] !== undefined ? [call.files["base"].trim()] : []));
      expect(bases[0]).toBe(written);
    });

    // A signal during the proofs: no verdict, and the round is not used.
    await withRun({ acts: [finds(SOUND_PROOF), finds(SOUND_PROOF)] }, async (repo) => {
      const outcome = await repo.start({ fault: "stopped proofs" });
      expect(await proofsAsked(repo)).toContainEqual({ command: COMMAND, state: "head" });
      await expectNoVerdict(repo, outcome);
      expect(outcome.json()).toMatchObject({ result: null, stopped: "the command was stopped by a signal" });
      await expectNoFolder(repo);
      const again = await repo.start({ fault: null });
      expect(again.code, again.said).toBe(1);
      expect(await journalInShort(repo)).toEqual(["attempt 1 1", "attempt-end 1 1 finished", "attempt 1 2", "attempt-end 1 2 finished", "record 1 2"]);
    });
  });

  it("REQ-070/S-3/AC-4 replays a list of proofs on a head without a session nor a line in the journal", async () => {
    await withRun({ acts: [SOUND] }, async (repo) => {
      const { root, head: written } = repo;
      const prepared = await repo.review(await prepareArgs(repo, written, "journal"));
      expect(prepared.code, said(prepared)).toBe(0);
      const other = await repo.push("change", guide(DEFECT, OTHER_LINE));
      const fixed = await repo.push("change", guide(FIX));
      await git(["fetch", "-q", "origin", `refs/pull/${String(PR)}/head`], root);
      const base = await git(["merge-base", "origin/main", fixed], root);
      const journal = await readFile(join(repo.kept, "journal.jsonl"), "utf8");

      const print = "0c".repeat(32);
      const replayed = (head: string, fault?: "no proofs"): ReturnType<typeof replayProofs> => {
        const input: object = { base, head, proofs: [{ id: "R1-1", print, purpose: "correction", requests: [{ command: COMMAND, state: "head" }] }] };
        return replayProofs(root, input as Parameters<typeof replayProofs>[1], repo.ports(fault) as Parameters<typeof replayProofs>[2]);
      };
      const entry = (head: string, result: string, accepted: boolean): Json => ({ id: "R1-1", print, head, purpose: "correction", on_head: { result }, on_other: null, accepted });
      const gone = await replayed(fixed);
      expect(gone).toMatchObject([entry(fixed, "gone", true)]);
      expect(gone).toHaveLength(1);
      expect(JSON.stringify(gone)).not.toContain(GITHUB_SECRET);
      expect(await replayed(other)).toMatchObject([entry(other, "still there", false)]);
      // A proof that the box could not run has no entry.
      expect(await replayed(fixed, "no proofs")).toEqual([]);

      expect(await repo.sessions()).toEqual([]);
      expect(await readFile(join(repo.kept, "journal.jsonl"), "utf8")).toBe(journal);
      await expectNoFolder(repo);
    });
  });

  it("REQ-070/S-3/AC-4 runs no code of a fork, nor of a trial whose head is not in what it names, and runs the proofs of a trial of this repository", async () => {
    await withRun({ acts: [finds(SOUND_PROOF)] }, async (repo) => {
      const { root, path } = repo;
      const author = path("author");
      await git(["branch", "planted", "main"], author);
      const planted = await commitOnBranch(author, guide(DEFECT), "planted");
      await git(["push", "-q", "origin", "planted"], author);
      await git(["fetch", "-q", "origin"], root);
      await git(["fetch", "-q", "origin", `refs/pull/${String(PR)}/head`], root);
      const main = await git(["rev-parse", "origin/main"], root);
      const ancestor = await git(["rev-parse", "change~1"], author);
      vi.stubEnv("FX_REVIEW_RECORDS", repo.records);
      vi.stubEnv("FX_GH_BIN", path("gh"));

      const { model, effort, minutes, session_usd: session, total_usd: total } = SETTINGS;
      const limits = { minutes, session_usd: session, total_usd: total, other_model: OTHER_MODEL };
      const trial = (head: string, from: Json): ReturnType<typeof runReview> => {
        const input: object = { target: { trial: { main, head, text: main, title: TITLE, description: "Four documents.", from } }, model, effort, mode: "one", limits };
        return runReview(root, input as Parameters<typeof runReview>[1], repo.ports() as Parameters<typeof runReview>[2]);
      };
      for (const [name, changes, head, from] of [
        ["a pull request of a fork", { isCrossRepository: true }, repo.head, { pr: PR }],
        ["a merged pull request of a fork", { isCrossRepository: true, state: "MERGED" }, repo.head, { pr: PR }],
        ["a head that is not in the pull request", {}, planted, { pr: PR }],
        ["a head that is not the tip of the branch", {}, repo.head, { branch: "planted" }],
      ] as const) {
        await repo.pull({ isCrossRepository: false, state: "OPEN", ...changes });
        const outcome = await trial(head, from);
        expect(outcome.problems.map(({ code }) => code), name).toEqual(["REVIEW_FOREIGN"]);
        expect(outcome, name).toMatchObject({ record: null, stopped_by: "runner", sessions: [] });
        expect([await repo.sessions(), await proofsAsked(repo)], name).toEqual([[], []]);
      }

      await repo.pull({ isCrossRepository: false, state: "MERGED" });
      for (const [name, head, from] of [
        ["an earlier head of a merged pull request", ancestor, { pr: PR }],
        ["the tip of a branch", planted, { branch: "planted" }],
      ] as const) {
        const { record, problems, stopped } = await trial(head, from);
        expect(record, `${name}: ${JSON.stringify([problems, stopped])}`).toMatchObject({
          envelope: { trial: true, round: 1, head, model: MODEL },
          open: [{ finding: { id: "R1-1", status: "confirmed" } }],
          replays: [{ id: "R1-1", head, purpose: "finding", on_head: { result: "still there" }, on_other: { result: "gone" }, accepted: true }],
        });
      }
      expect(await journalLines(repo)).toEqual([]);
    });

    // The branch goes to a fork during the session: it is looked at again before the first run.
    await withRun({ acts: [{ ...finds(SOUND_PROOF), meanwhile: "fork" }] }, async (repo) => {
      await expectNoVerdict(repo, await repo.start(), "REVIEW_FOREIGN");
      expect(await repo.sessions()).toHaveLength(1);
      expect(await proofsAsked(repo)).toEqual([]);
    });

    // The pull request of a trial moves during the session: its new tip leaves the head out, or comes after it.
    for (const [name, move, codes] of [
      ["a tip without the head", leaveOut, ["REVIEW_FOREIGN"]],
      ["one more commit", (repo: PullRepo) => repo.push("change", { "docs/later.md": "Later.\n" }), []],
    ] as const) {
      await withRun({ acts: [finds(SOUND_PROOF)] }, async (repo) => {
        const { record, problems } = await trialMoved(repo, move);
        expect(await repo.sessions(), name).toHaveLength(1);
        expect(problems.map(({ code }) => code), name).toEqual(codes);
        if (codes.length > 0) expect([record, await proofsAsked(repo)], name).toEqual([null, []]);
        else expect(record, name).toMatchObject({ envelope: { trial: true, head: repo.head }, replays: [{ id: "R1-1", head: repo.head, accepted: true }] });
      });
    }
  });

  it("REQ-070/S-3/AC-4 withdraws a high finding on a proof that breaks a file of the finding, and keeps it open for another one", async () => {
    const command = `grep -q Halve ${GUIDE_FILE}`;
    const reading = findings().guide["proof"] as Json;
    for (const [broken, code, accepted] of [
      [NOTES_FILE, 1, false],
      [GUIDE_FILE, 0, true],
    ] as const) {
      const breaks = `echo "# Nothing" > ${broken}`;
      const recheck = { result: "withdrawn", proof: { command, exit: 0, output: "", breaks } };
      await withRun({ acts: [finds(reading), rechecks(recheck)] }, async (repo) => {
        const refused = await repo.start();
        expect(refused.code, refused.said).toBe(1);
        expect(await proofsAsked(repo)).toEqual([]);
        const { head } = repo;
        await answer(repo, head, { answer: "disputed", evidence: "The guide is about whole numbers." });

        const outcome = await repo.start();
        expect(outcome.code, `${broken}: ${outcome.said}`).toBe(code);
        // The run of the break is asked for the files that the finding names.
        const asked = await proofsAsked(repo);
        expect(asked).toEqual(expect.arrayContaining([{ command, state: "head" }, { command, state: { change: breaks, files: [GUIDE_FILE] } }]));
        const problems = outcome.json()["problems"] as Json[];
        expect(problems.map((item) => item["code"])).toEqual(accepted ? [] : ["REVIEW_WITHDRAW"]);
        const record = await lastRecord(repo);
        expect(record).toMatchObject({
          envelope: { round: 2 },
          result: { verdict: accepted ? "GO" : "NO-GO", blocking: accepted ? [] : ["R1-1"] },
          replays: [{ id: "R1-1", head, purpose: "withdrawal", on_head: { result: "gone" }, on_other: { result: accepted ? "still there" : "cannot tell" }, accepted }],
          review: { rechecks: [{ id: "R1-1", result: "withdrawn" }], ...triedAll(GUARANTEES) },
        });
        expect((record["open"] as Json[]).map(({ since, result }) => [since, result])).toEqual(accepted ? [] : [[1, "stands"]]);
        expect(await chainFaults(repo)).toEqual([]);
      });
    }

    // A check by hand runs no proof: it says the same.
    await withRun({ acts: [finds(reading)] }, async (repo) => {
      await repo.start();
      const { head } = repo;
      await answer(repo, head, { answer: "disputed", evidence: "The guide is about whole numbers." });
      await repo.review(await prepareArgs(repo, head, "hand"));
      const start = JSON.parse(await readFile(join(outOf(repo, "hand"), "start.json"), "utf8")) as Json;
      const recheck = { result: "withdrawn", proof: { command, exit: 0, output: "", breaks: `echo "# Nothing" > ${GUIDE_FILE}` } };
      const file = { ...start, ...rechecks(recheck).review, summary: "Withdrawn.", files: (start["files"] as Json[]).map(({ path }) => ({ path, ...READ })) };
      const byHand = await repo.review(await checkArgs(repo, head, "hand", file));
      expect(byHand.code, said(byHand)).toBe(1);
      expect(said(byHand)).toMatch(/\bREVIEW_WITHDRAW R1-1\b/);
      expect(await lastRecord(repo)).toMatchObject({ open: [{ finding: { id: "R1-1" }, result: "stands" }] });
    });
  });
});
