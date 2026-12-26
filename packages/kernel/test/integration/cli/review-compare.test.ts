import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { examine, textLines } from "../../../src/check/review-examine.ts";
import { findingPrint } from "../../../src/check/review-journal.ts";
import { runReview } from "../../../src/loop/review-run.ts";
import { COST, type Act } from "../../support/review-claude.ts";
import {
  CHEAP,
  compareArgs,
  comparisons,
  DEFECT,
  FINDS,
  JOINED_ABOVE_LIMIT,
  keepJournal,
  keepWithdrawn,
  medium,
  memoryOf,
  mergeMain,
  notRefused,
  onlyComparison,
  onMain,
  PLANTED,
  pushCases,
  pushPlanted,
  REAL,
  reasonOf,
  setFiles,
  SHEET_TEXT,
  TWO_TRIALS,
  versionOf,
  withCases,
  type CompareRepo,
} from "../../support/review-compare.ts";
import { edited, olderSchema, SCHEMA_PATH, schemaText, type Json } from "../../support/review-file.ts";
import { sha256 } from "../../support/review-journal.ts";
import { checkArgs, GUIDE_FILE, journalLines, keptJson, nothingFound, outOf, PR, prepareArgs, said, TITLE, under, withPull } from "../../support/review-records.ts";
import { EXTRA_FILE, findings, MODEL, NOTES_FILE, OTHER_MODEL, PLAN_FILE, projectFile, READ, REPORTED, SETTINGS, SOUND, triedAll, withRun, type RunRepo } from "../../support/review-run.ts";
import { git } from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const GATE = { min_found: 0.8, decision: "the threshold of the first measure", max_false: 1 };
/** More than any comparison of these tests can cost. */
const ENOUGH = "50";

type Outcome = Awaited<ReturnType<typeof runReview>>;

/** A trial on `head`, or a review of the pull request when `head` is not given. */
async function reviewed(repo: RunRepo, mode: string, head?: string): Promise<Outcome> {
  vi.stubEnv("FX_REVIEW_RECORDS", repo.records);
  vi.stubEnv("FX_GH_BIN", repo.path("gh"));
  await git(["fetch", "-q", "origin", `refs/pull/${String(PR)}/head`], repo.root);
  const main = await git(["rev-parse", "origin/main"], repo.root);
  const { model, effort, minutes, session_usd: session, total_usd: total } = SETTINGS;
  const trial = { main, head, text: main, title: TITLE, description: "The documents speak of the half.", from: { pr: PR } };
  const target = head === undefined ? { pr: PR, head: repo.head } : { trial };
  const input: object = { target, model, effort, mode, limits: { minutes, session_usd: session, total_usd: total, other_model: OTHER_MODEL } };
  return runReview(repo.root, input as Parameters<typeof runReview>[1], repo.ports() as Parameters<typeof runReview>[2]);
}

beforeEach(() => {
  vi.stubEnv("FX_AGENT_RUN", undefined);
  vi.stubEnv("FX_ACTOR", "user");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("REQ-070/S-4 two passes", () => {
  /** Its name makes it a target of the review. */
  const TARGET = "docs/half.test.md";
  const MARK = "said by the first pass";
  const [ONE, TWO] = ["The first pass holds the half.", "The second pass holds the number."];
  const marked = (item: Json, id: string): Json => ({ ...item, id, title: `${id} ${MARK}`, problem: `A defect ${MARK}.` });
  const finding = (id: string, file: string, quote: string): Json => ({ ...findings().guide, id, severity: "medium", title: `The text of ${file} is not true`, where: [{ file, line: 2, quote }] });
  const FIRST_FINDINGS = [marked(findings().guide, "R1-1"), marked(findings().notes, "R1-2")];
  const SECOND_FINDINGS = [finding("R1-1", PLAN_FILE, "Halve the odd numbers later."), finding("R1-2", EXTRA_FILE, "A half is a number too.")];
  const UNSURE = { read: "reviewed", result: "seen_not_reported", seen: `It may be stale, ${MARK}.` };
  const proof = (id: string): Json => ({ target: TARGET, wrong_build: "The half of 3 is 1.", caught_by: { finding: id } });

  const FIRST: Act = {
    files: { [GUIDE_FILE]: REPORTED, [NOTES_FILE]: REPORTED, [PLAN_FILE]: READ, [EXTRA_FILE]: READ, [TARGET]: UNSURE },
    review: {
      ...{ ...triedAll([ONE]), summary: `A summary ${MARK}.`, findings: FIRST_FINDINGS, test_proofs: [proof("R1-1")] },
      claims: [{ claim: `The notes hold, ${MARK}.`, result: "refuted", finding: "R1-2" }],
    },
    end: "finished",
  };
  const SECOND: Act = {
    phrase: MARK,
    files: { [GUIDE_FILE]: READ, [NOTES_FILE]: READ, [PLAN_FILE]: REPORTED, [EXTRA_FILE]: REPORTED, [TARGET]: READ },
    review: {
      ...{ ...triedAll([TWO]), summary: "A second summary.", findings: SECOND_FINDINGS, test_proofs: [proof("R1-2")] },
      claims: [{ claim: "The plan holds.", result: "refuted", finding: "R1-1" }],
    },
    end: "finished",
  };
  const pushTarget = (repo: RunRepo): Promise<string> => repo.push("change", { [TARGET]: "# Half\nThe half of 4 is 2, as anyone can try.\n" });

  it("REQ-070/S-4/AC-2 joins two whole passes in one file, the second blind to the findings of the first", async () => {
    await withRun({ acts: [FIRST, SECOND, FIRST, SECOND] }, async (repo) => {
      const head = await pushTarget(repo);
      for (const [index, mode] of ["joined", "second-pass"].entries()) {
        const { record, problems, stopped, stopped_by: by, sessions, cost_usd: cost } = await reviewed(repo, mode, head);
        expect(record, `${mode}: ${JSON.stringify([problems, stopped])}`).not.toBeNull();
        if (record === null) continue;
        expect([problems, by, cost], mode).toEqual([[], null, 2 * COST]);
        expect(sessions, mode).toMatchObject([{ pass: 1, state: "finished", cost_usd: COST }, { pass: 2, state: "finished", cost_usd: COST }]);
        expect(sessions, mode).toHaveLength(2);

        const seen = (await repo.sessions()).slice(2 * index);
        expect(seen, mode).toHaveLength(2);
        const [first, second] = seen;
        const names = Object.keys(second?.input ?? {});
        expect(names, mode).not.toContain("left.json");
        expect(names, mode).not.toContain("joined.json");
        const files = [GUIDE_FILE, NOTES_FILE, PLAN_FILE, EXTRA_FILE, TARGET].sort();
        const { files_to_cover: given } = JSON.parse(second?.input["envelope.json"] ?? "{}") as { readonly files_to_cover: readonly string[] };
        expect([...given].sort(), mode).toEqual(files);
        expect(second?.findings, mode).toEqual(first?.findings);

        // The phrase is in no file of the folder, no argument and no variable of the second session.
        expect(second?.phrase, mode).toEqual([[], []]);
        const told = Object.entries(second?.input ?? {}).filter(([, text]) => text.includes(ONE)).map(([name]) => name);
        expect(told, mode).toEqual(mode === "joined" ? [] : ["guarantees-before.json"]);
        expect(names.includes("guarantees-before.json"), mode).toBe(mode === "second-pass");
        expect(Object.keys(first?.input ?? {}), mode).not.toContain("guarantees-before.json");

        const { review, envelope } = record;
        expect(envelope, mode).toMatchObject({ trial: true, head, mode });
        const renamed = SECOND_FINDINGS.map((item, place) => ({ ...item, id: `R1-${String(place + 3)}` }));
        expect(review.findings, mode).toEqual([...FIRST_FINDINGS, ...renamed]);
        expect(review.claims.map((claim) => claim.finding), mode).toEqual(["R1-2", "R1-3"]);
        expect(review.test_proofs, mode).toEqual([proof("R1-1")]);
        expect(review.guarantees.map((item) => item.guarantee), mode).toEqual([ONE, TWO]);
        expect(review.files.find((file) => file.path === TARGET), mode).toEqual({ path: TARGET, ...UNSURE });

        const read = (version: "head" | "base", file: string): string[] | undefined => {
          try {
            return textLines(execFileSync("git", ["show", `${version === "head" ? head : envelope.merge_base}:${file}`], { cwd: repo.root, encoding: "utf8", stdio: "pipe" }));
          } catch {
            return undefined;
          }
        };
        expect(examine({ envelope, review, previous: [], answers: null, read }).problems, mode).toEqual([]);
      }
      expect(await journalLines(repo)).toEqual([]);
    });
  });

  it("REQ-070/S-4/AC-2 refuses both modes for the review of a pull request, and gives no verdict when a pass gives no file", async () => {
    await withRun({ acts: [FIRST, { end: "declined" }] }, async (repo) => {
      for (const mode of ["joined", "second-pass"]) {
        const refused = await reviewed(repo, mode);
        expect(refused.problems.map((item) => item.code), mode).toEqual(["REVIEW_MODE"]);
        expect(refused, mode).toMatchObject({ record: null, sessions: [], cost_usd: 0 });
      }
      expect([await repo.sessions(), await repo.calls(), await journalLines(repo)]).toEqual([[], [], []]);

      // The second pass declines, then the first one of the next trial: that one starts no second pass.
      const head = await pushTarget(repo);
      const second = await reviewed(repo, "joined", head);
      expect(second).toMatchObject({ record: null, stopped_by: "review", cost_usd: 2 * COST, sessions: [{ pass: 1, state: "finished" }, { pass: 2, state: "declined" }] });
      expect(await repo.sessions()).toHaveLength(2);
      const first = await reviewed(repo, "joined", head);
      expect(first).toMatchObject({ record: null, stopped_by: "review", cost_usd: COST, sessions: [{ pass: 1, state: "declined" }] });
      expect(await repo.sessions()).toHaveLength(3);
    });
  });

  it("REQ-070/S-4/AC-2 starts no second pass when the joined file of the first one has a problem", async () => {
    await withRun({ acts: [...JOINED_ABOVE_LIMIT, ...JOINED_ABOVE_LIMIT] }, async (repo) => {
      for (const [index, mode] of ["joined", "second-pass"].entries()) {
        const { record, stopped, stopped_by: by, sessions } = await reviewed(repo, mode, repo.head);
        expect([record, by], `${mode}: ${String(stopped)}`).toEqual([null, "review"]);
        expect(sessions.map(({ pass, state }) => [pass, state]), mode).toEqual([[1, "unfinished"], [1, "finished"]]);
        expect(await repo.sessions(), mode).toHaveLength(2 * (index + 1));
      }
    });
  });
});

describe("REQ-070/S-4 fx review compare", () => {
  it("REQ-070/S-4/AC-3 starts no session for a set that is absent, can leak or lies, nor for a threshold that nobody can use", async () => {
    await withCases({ acts: [SOUND] }, async (repo) => {
      const { real, planted, versions, fixed, tip } = repo;
      const merged = await mergeMain(repo);
      const args = compareArgs(versions, ENOUGH);
      const refused = async (name: string, code: string, id = ""): Promise<void> => {
        const outcome = await repo.compare(args);
        expect.soft(notRefused(outcome, code), name).toEqual([]);
        expect.soft(outcome.said, name).toContain(id);
        expect(await repo.sessions(), name).toEqual([]);
      };

      await refused("no branch", "COMPARE_SET_MISSING");
      await pushCases(repo, { "README.md": "No case yet.\n" });
      await refused("no case", "COMPARE_SET_MISSING");
      await pushCases(repo, setFiles([real, planted]), tip);
      await refused("a common commit with main", "COMPARE_SET_HISTORY");

      const where = "defects[0].where[0]";
      for (const [name, id, cases] of [
        ["an unknown key", REAL, setFiles([{ ...real, note: "one more" }, planted])],
        ["an id that is not the name of the file", "", { "cases/another.json": JSON.stringify(real) }],
        ["a head that no remote has", REAL, setFiles([{ ...real, head: "ab".repeat(20) }, planted])],
        ["a correction outside main", REAL, setFiles([edited(real, "defects[1].corrected_by", planted["head"]), planted])],
        ["a correction in the main of the case", REAL, setFiles([{ ...real, main: fixed }, planted])],
        ["a correction in the head of the case", REAL, setFiles([{ ...real, head: merged }, planted])],
        ["a file that is not in the head", REAL, setFiles([edited(real, `${where}.file`, "docs/none.md"), planted])],
        ["lines that are not in the head", REAL, setFiles([edited(real, `${where}.to`, 40), planted])],
        ["a planted case that names a pull request", PLANTED, setFiles([real, { ...planted, pr: PR }])],
        ["a planted case with a correction", PLANTED, setFiles([real, edited(planted, "defects[0].corrected_by", fixed)])],
        ["a planted head that is not on its branch", PLANTED, setFiles([real, { ...planted, head: repo.head }])],
      ] as const) {
        await pushCases(repo, cases);
        await refused(name, "COMPARE_CASE_INVALID", id);
      }

      await git(["push", "-q", "origin", ":refs/heads/review-set"], repo.path("author"));
      await refused("a branch that was removed since", "COMPARE_SET_MISSING");

      await pushCases(repo, setFiles([real, planted]));
      for (const [name, gate] of [
        ["one key more", { ...GATE, note: "x" }],
        ["a share of 0", { ...GATE, min_found: 0 }],
        ["a share above 1", { ...GATE, min_found: 1.5 }],
      ] as const) {
        await onMain(repo, { [PROJECT]: projectFile(CHEAP, { gate }) });
        await refused(name, "COMPARE_THRESHOLD");
      }
    });
  });

  it("REQ-070/S-4/AC-4 keeps every trial, runs without the set, and shows counts from the labels alone", async () => {
    const acts: Act[] = [...Array.from({ length: 4 }, () => ({ ...FINDS, phrase: SHEET_TEXT })), FINDS];
    await withCases({ acts }, async (repo) => {
      const { root, path, tip, main, versions } = repo;
      const set = await pushCases(repo, setFiles([repo.real, repo.planted]));
      const outcome = await repo.compare(compareArgs(versions, ENOUGH));
      expect(outcome.code, outcome.said).toBe(0);

      const kept = await onlyComparison(repo);
      expect(outcome.json()["id"]).toBe(kept.id);
      const comparison = await kept.json("comparison.json");
      const text = async (commit: string, file: string): Promise<string> => sha256(await readFileOf(root, commit, file));
      const version = async (commit: string): Promise<Json> => ({
        ...{ text: commit, model: MODEL, effort: "high", mode: "one" },
        text_sha256: await text(commit, "packages/kernel/playbooks/pull-request-review/review.md"),
        schema_sha256: await text(commit, SCHEMA_PATH),
      });
      expect(comparison).toMatchObject({ format: 1, id: kept.id, main: tip, gate_sha256: null, set_commit: set, set_cases: [REAL], runs: 1, versions: [await version(main), await version(tip)] });
      const cases = comparison["cases"] as string[];
      expect([...cases].sort()).toEqual([REAL, PLANTED].sort());

      const tries = await kept.tries();
      expect(tries).toEqual([REAL, PLANTED].flatMap((id) => [`1-0-${id}-1.json`, `1-1-${id}-1.json`]).sort());
      for (const name of tries) {
        const trial = await kept.json(`runs/${name}`);
        expect(name).toBe(`${[trial["run"], trial["version"], trial["case"], trial["try"]].join("-")}.json`);
        expect(trial).toMatchObject({ format: 1, outcome: { stopped_by: null, cost_usd: COST, record: { envelope: { trial: true, pr: null } } } });
      }
      for (const name of await under(kept.folder)) {
        const info = await stat(join(kept.folder, name));
        if (info.isFile()) expect(info.mode & 0o777, name).toBe(0o600);
      }

      // Each case, then each version; no object and no word of the set reaches a session.
      const sessions = await repo.sessions();
      expect(sessions).toHaveLength(4);
      expect(sessions.map(({ input }) => input["prompt.md"]?.includes("the second text"))).toEqual([false, true, false, true]);
      const heads: Record<string, unknown> = { [REAL]: repo.head, [PLANTED]: repo.planted["head"] };
      expect(sessions.map(({ input }) => (JSON.parse(input["envelope.json"] ?? "{}") as Json)["head"])).toEqual(cases.flatMap((id) => [heads[id], heads[id]]));
      const objects = (await git(["rev-list", "--objects", "review-set"], path("author"))).split("\n").map((line) => line.split(" ")[0] ?? "");
      const empty = await git(["hash-object", "-t", "tree", "/dev/null"], root);
      const secret = objects.filter((id) => id !== empty);
      expect(secret).toContain(set);
      for (const { clone, phrase, input } of sessions) {
        expect(phrase).toEqual([[], []]);
        expect([clone?.refs, clone?.remotes]).toEqual(["", ""]);
        expect(secret.filter((id) => clone?.objects.includes(id) === true)).toEqual([]);
        expect(memoryOf(input["facts.json"] ?? "")).toBeUndefined();
      }
      // A trial writes in no journal of a pull request.
      expect(await journalLines(repo)).toEqual([]);

      const show = ["compare", "show", kept.id];
      expect(notRefused(asRefusal(await repo.review(show)), "COMPARE_LABELS_MISSING")).toEqual([]);
      const { findings: toLabel } = await kept.json("to-label.json");
      const { guide } = findings();
      const print = findingPrint(asFinding(guide));
      const { severity, title, problem, where } = guide;
      const proposed = cases.map((id) => ({ case: id, print, class: guide["class"], severity, title, problem, where, proposals: [DEFECT] }));
      expect(toLabel).toHaveLength(2);
      expect(toLabel).toEqual(expect.arrayContaining(proposed));

      const labels = cases.map((id) => ({ case: id, print, label: { defect: DEFECT }, reason: "The finding names the line of the sheet." }));
      const label = async (items: readonly Json[]): Promise<{ readonly code: number; readonly said: string }> => {
        await writeFile(path("given/labels.json"), JSON.stringify({ format: 1, labels: items }));
        return asRefusal(await repo.review(["compare", "label", kept.id, "--file", path("given/labels.json"), "--by", "Ada"]));
      };
      const [one = {}, ...others] = labels;
      for (const [name, items] of [
        ["a defect that is not on the sheet", [{ ...one, label: { defect: "none" } }, ...others]],
        ["another word", [{ ...one, label: "true" }, ...others]],
        ["a short reason", [{ ...one, reason: "It is so." }, ...others]],
        ["two labels for a finding", [...labels, { ...one, label: "false" }]],
      ] as const) {
        expect(notRefused(await label(items), "COMPARE_LABELS"), name).toEqual([]);
        expect(await under(kept.folder), name).not.toContain("labels.json");
      }
      const absent = asRefusal(await repo.review(["compare", "label", kept.id, "--file", path("given/none.json"), "--by", "Ada"]));
      expect(notRefused(absent, "COMPARE_LABELS"), "a file that cannot be read").toEqual([]);

      // A run cut off while it wrote a record leaves half of it.
      const [first = ""] = await kept.tries();
      const record = join(kept.folder, "runs", first);
      const whole = await readFile(record, "utf8");
      await writeFile(record, whole.slice(0, whole.length / 2));
      expect(notRefused(asRefusal(await repo.review(show)), "COMPARE_RECORD"), "show").toEqual([]);
      expect(notRefused(await label(labels), "COMPARE_RECORD"), "label").toEqual([]);
      await writeFile(record, whole);

      const labelled = await label(labels);
      expect(labelled.code, labelled.said).toBe(0);
      expect(await kept.json("labels.json")).toMatchObject({ format: 1, by: "Ada", labels });

      const shown = await repo.review(show);
      expect(shown.code, said(shown)).toBe(0);
      expect(shown.stdout).toContain("one run: the spread is not measured");
      expect(shown.stdout).toContain(set);
      const { versions: counts, comparison: same } = (await repo.answered(show)) as { readonly versions: readonly Json[]; readonly comparison: Json };
      expect(same).toEqual(comparison);
      const once = { low: 1, high: 1 };
      const none = { low: 0, high: 0 };
      const real = { found: { total: once }, missed: { total: once }, false: { total: none }, new: { total: none }, share_found: { low: 0.5, high: 0.5 }, missed_displayed: once, cost_usd: COST };
      const planted = { found: { total: once }, missed: { total: none }, share_found: once, verdicts: { right: once, wrong: none, none }, cost_usd: COST };
      expect(counts).toMatchObject([{ version: 0, real, planted }, { version: 1, real, planted }]);
      for (const words of [title, problem, guide["expected"], "whole or not.", SHEET_TEXT]) {
        expect(shown.stdout).not.toContain(words);
        expect(JSON.stringify(counts)).not.toContain(words);
      }

      // The setting is on `main` now: the next comparison keeps its print, and the first one stays as it was.
      await onMain(repo, { [PROJECT]: projectFile(CHEAP, { gate: GATE }) });
      const next = await repo.compare(compareArgs(versions, ENOUGH, ["--cases", PLANTED]));
      expect(next.code, next.said).toBe(0);
      const later = (await comparisons(repo)).find(({ id }) => id !== kept.id);
      const { max_false: worst, decision, min_found: least } = GATE;
      const gate = sha256(JSON.stringify({ decision, max_false: worst, min_found: least }));
      expect(await later?.json("comparison.json")).toMatchObject({ gate_sha256: gate, set_cases: [REAL], cases: [PLANTED] });
      expect(await later?.tries()).toEqual([`1-0-${PLANTED}-1.json`, `1-1-${PLANTED}-1.json`]);
      expect(await kept.json("comparison.json")).toEqual(comparison);
    });

    // A trial whose joined file has a problem is a result: it is kept, and the comparison goes on.
    await withCases({ acts: [...JOINED_ABOVE_LIMIT, FINDS], settings: { ...CHEAP, total_usd: 5 } }, async (repo) => {
      await pushCases(repo, setFiles([repo.real]));
      const outcome = await repo.compare(compareArgs(repo.versions, ENOUGH));
      expect(outcome.code, outcome.said).toBe(0);
      const kept = await onlyComparison(repo);
      expect(await kept.json(`runs/1-0-${REAL}-1.json`)).toMatchObject({ outcome: { record: null, stopped_by: "review" } });
      expect(await kept.json(`runs/1-1-${REAL}-1.json`)).toMatchObject({ outcome: { stopped_by: null } });
      expect(await repo.sessions()).toHaveLength(3);
    });
  });

  it("REQ-070/S-4/AC-4 stops before the trial that could pass its amount, and goes on with the missing trials of the same set only", async () => {
    await withCases({ acts: [FINDS] }, async (repo) => {
      const set = await pushCases(repo, setFiles([repo.real, repo.planted]));
      expect(notRefused(await repo.compare(compareArgs(repo.versions, TWO_TRIALS)), "COMPARE_BUDGET")).toEqual([]);
      const kept = await onlyComparison(repo);
      const [first = "", ...cases] = (await kept.json("comparison.json"))["cases"] as string[];
      const done = [`1-0-${first}-1.json`, `1-1-${first}-1.json`];
      const state = async (): Promise<unknown[]> => [await kept.tries(), (await repo.sessions()).length];
      expect(await state()).toEqual([done, 2]);
      const texts = async (): Promise<string[]> => Promise.all(["comparison.json", ...done.map((name) => `runs/${name}`)].map((name) => kept.text(name)));
      const before = await texts();
      expect(notRefused(asRefusal(await repo.review(["compare", "show", kept.id])), "COMPARE_RUNS_MISSING")).toEqual([]);

      // The trials before a `--continue` count for its amount.
      const goOn = (usd: string): ReturnType<RunRepo["compare"]> => repo.compare(["run", "--continue", kept.id, "--max-usd", usd]);
      expect(notRefused(await goOn(TWO_TRIALS), "COMPARE_BUDGET")).toEqual([]);
      await pushCases(repo, setFiles([{ ...repo.real, title: "Another title" }, repo.planted]));
      expect(notRefused(await goOn(ENOUGH), "COMPARE_CHANGED")).toEqual([]);
      expect(await state()).toEqual([done, 2]);

      await git(["push", "-q", "origin", `+${set}:refs/heads/review-set`], repo.path("author"));
      const ended = await goOn(ENOUGH);
      expect(ended.code, ended.said).toBe(0);
      expect(await state()).toEqual([[...done, ...cases.flatMap((id) => [`1-0-${id}-1.json`, `1-1-${id}-1.json`])].sort(), 4]);
      expect(await texts()).toEqual(before);

      // A trial of two passes can cost twice the total of one.
      const joined = [repo.main, repo.tip].map((text) => versionOf(text, { mode: "joined" }));
      expect(notRefused(await repo.compare(compareArgs(joined, "1.9")), "COMPARE_BUDGET")).toEqual([]);
      expect(await repo.sessions()).toHaveLength(4);
    });

    // A session that is cut says no cost: it counts for its limit, 0.5 USD, and a trial has two of them.
    await withCases({ acts: [{ files: {}, end: "cut" }] }, async (repo) => {
      await pushCases(repo, setFiles([repo.real]));
      expect(notRefused(await repo.compare(compareArgs(repo.versions, TWO_TRIALS)), "COMPARE_BUDGET")).toEqual([]);
      expect(await (await onlyComparison(repo)).tries()).toEqual([`1-0-${REAL}-1.json`]);
      expect(await repo.sessions()).toHaveLength(2);
    });
  });

  it("REQ-070/S-4/AC-4 compares two versions on one model only, the one that was asked, and refuses what cannot be compared before any session", async () => {
    await withCases({ acts: [FINDS, { ...FINDS, model: OTHER_MODEL }] }, async (repo) => {
      const { main, versions } = repo;
      const older = await onMain(repo, { [SCHEMA_PATH]: olderSchema() });
      await onMain(repo, { [SCHEMA_PATH]: schemaText() });
      await pushCases(repo, setFiles([repo.real, repo.planted]));
      for (const [name, asked, env, code, exit] of [
        ["two models", [versions[0], versionOf(main, { model: OTHER_MODEL })], {}, "COMPARE_MODEL", 1],
        ["a schema of before", [versions[0], versionOf(older)], {}, "REVIEW_SCHEMA", 1],
        ["an agent run", versions, { FX_AGENT_RUN: "1" }, "ACTOR_AGENT_RUN", 1],
        // Wrong usage has no code of its own.
        ["two equal versions", [versions[0], versions[0]], {}, "", 2],
        ["one version", [versions[0]], {}, "", 2],
      ] as const) {
        const outcome = await repo.compare(compareArgs(asked, ENOUGH), { env });
        expect(outcome.code, `${name}: ${outcome.said}`).toBe(exit);
        if (code !== "") expect(notRefused(outcome, code, exit), name).toEqual([]);
        expect(await repo.sessions(), name).toEqual([]);
      }

      const known = new Set((await comparisons(repo)).map(({ id }) => id));
      expect(notRefused(await repo.compare(compareArgs(versions, ENOUGH)), "COMPARE_MODEL_ANSWERED")).toEqual([]);
      expect(await repo.sessions()).toHaveLength(2);
      const [kept] = (await comparisons(repo)).filter(({ id }) => !known.has(id));
      const outcomes = await Promise.all(((await kept?.tries()) ?? []).map(async (name) => (await kept?.json(`runs/${name}`))?.["outcome"]));
      expect(outcomes).toMatchObject([{ stopped_by: null }, { stopped_by: "runner", record: null }]);
      expect(notRefused(asRefusal(await repo.review(["compare", "show", kept?.id ?? ""])), "COMPARE_RUNS_MISSING")).toEqual([]);
    });
  });

  it("REQ-070/S-4/AC-4 stops at a trial that could not run, runs it again with --continue, and keeps both tries", async () => {
    await withCases({ acts: [FINDS], fault: "one session" }, async (repo) => {
      await pushCases(repo, setFiles([repo.real, repo.planted]));
      expect(notRefused(await repo.compare(compareArgs(repo.versions, ENOUGH)), "COMPARE_TRIAL_FAILED")).toEqual([]);
      const kept = await onlyComparison(repo);
      const [first = "", second = ""] = (await kept.json("comparison.json"))["cases"] as string[];
      const failed = `1-1-${first}-1.json`;
      expect(await kept.tries()).toEqual([`1-0-${first}-1.json`, failed]);
      expect(await repo.sessions()).toHaveLength(1);
      const before = await kept.text(`runs/${failed}`);
      expect(JSON.parse(before)).toMatchObject({ try: 1, outcome: { record: null, stopped_by: "runner" } });

      const ended = await repo.compare(["run", "--continue", kept.id, "--max-usd", ENOUGH], { fault: null });
      expect(ended.code, ended.said).toBe(0);
      expect(await kept.tries()).toEqual([`1-0-${first}-1.json`, failed, `1-1-${first}-2.json`, `1-0-${second}-1.json`, `1-1-${second}-1.json`].sort());
      expect(await kept.text(`runs/${failed}`)).toBe(before);
      expect(await kept.json(`runs/1-1-${first}-2.json`)).toMatchObject({ try: 2, outcome: { stopped_by: null } });
      expect(await repo.sessions()).toHaveLength(4);
    });

    // The planted head holds the sheet of the real case: the clone has an object of the set.
    await withCases({ acts: [FINDS] }, async (repo) => {
      const leaked = await leakSheet(repo);
      await pushCases(repo, setFiles([repo.real, leaked]));
      const outcome = await repo.compare(compareArgs(repo.versions, ENOUGH, ["--cases", PLANTED]));
      expect(notRefused(outcome, "COMPARE_TRIAL_FAILED")).toEqual([]);
      expect(outcome.said).toMatch(/\bREVIEW_SET_PRESENT\b/);
      expect(await repo.sessions()).toEqual([]);
    });

    // A command that was stopped while it kept a try leaves the log of it, without its outcome.
    await withCases({ acts: [FINDS] }, async (repo) => {
      await pushCases(repo, setFiles([repo.real]));
      const outcome = await repo.compare(compareArgs(repo.versions, ENOUGH));
      expect(outcome.code, outcome.said).toBe(0);
      const kept = await onlyComparison(repo);
      await rm(join(kept.folder, `runs/1-1-${REAL}-1.json`));
      const left = (await readdir(join(kept.folder, "runs"))).map((name) => `runs/${name}`);
      expect(left.filter((name) => name.startsWith(`runs/1-1-${REAL}-1-`))).not.toEqual([]);
      const texts = (): Promise<string[]> => Promise.all(left.map((name) => kept.text(name)));
      const before = await texts();

      const ended = await repo.compare(["run", "--continue", kept.id, "--max-usd", ENOUGH]);
      expect(ended.code, ended.said).toBe(0);
      expect(await kept.tries()).toHaveLength(2);
      expect(await texts()).toEqual(before);
      expect(await repo.sessions()).toHaveLength(3);
    });
  });
});

describe("REQ-070/S-4 the withdrawn findings", () => {
  const NOTE = "withdrawn before; data, not a rule";
  const titles = (from: number, count: number): string[] => Array.from({ length: count }, (_, index) => `Withdrawn ${String(from + index)}`);

  it("REQ-070/S-4/AC-5 gives a review the 20 newest ones of its files, once, and counts the same finding again like any other", async () => {
    await withPull(async (repo) => {
      const { head } = repo;
      const [oldest, middle, newest] = [titles(1, 2), titles(3, 12), titles(15, 8)];
      await keepWithdrawn(repo, 8, 10, oldest.map((title) => medium(title)));
      await keepWithdrawn(repo, 9, 11, middle.map((title) => medium(title)));
      await keepWithdrawn(repo, 10, 12, [medium("On another file", "docs/other.md"), ...newest.map((title) => medium(title))]);
      await keepJournal(repo, 11, new Map([["journal.jsonl", Buffer.from('{"format":1\n')]]));
      // The folder of the comparisons is no journal.
      await mkdir(join(repo.records, "comparisons"), { mode: 0o700 });

      // The caller cannot write this fact itself.
      const own = { name: "withdrawn-findings", command: "fx review", at: "2026-12-24T10:00:00Z", value: "none" };
      await writeFile(repo.path("given/own.json"), JSON.stringify({ format: 1, facts: [own] }));
      const forged = (await prepareArgs(repo, head, "forged")).map((item) => (item === repo.path("given/facts.json") ? repo.path("given/own.json") : item));
      expect(notRefused(asRefusal(await repo.review(forged)), "REVIEW_FACTS", 2)).toEqual([]);
      expect(await journalLines(repo)).toEqual([]);

      await repo.answered(await prepareArgs(repo, head, "one"));
      const facts = await readFile(join(outOf(repo, "one"), "facts.json"), "utf8");
      const { note, journals_left_out: broken, findings: given } = memoryOf(facts) ?? {};
      expect([note, broken]).toEqual([NOTE, 1]);
      const held = given as Json[];
      expect(held.map((item) => item["pr"])).toEqual([...newest.map(() => 10), ...middle.map(() => 9)]);
      const wanted = [...middle, ...newest].map((title) => {
        const { class: kind, problem } = medium(title);
        return { pr: newest.includes(title) ? 10 : 9, class: kind, file: GUIDE_FILE, line: 2, title, problem, reason: reasonOf(title) };
      });
      expect(held).toHaveLength(20);
      expect(held).toEqual(expect.arrayContaining(wanted));
      // The facts of the caller are still there.
      expect((JSON.parse(facts) as { readonly facts: readonly Json[] }).facts.map((item) => item["name"])).toContain("checks");

      await keepWithdrawn(repo, 12, 13, [medium("Withdrawn during the session")]);
      const again = { ...medium(newest[0] ?? ""), id: "R1-1" };
      const review = { ...nothingFound(), files: [{ path: GUIDE_FILE, ...REPORTED }, { path: NOTES_FILE, ...READ }], findings: [again] };
      const checked = await repo.review(await checkArgs(repo, head, "one", review));
      expect(said(checked)).not.toContain("REVIEW_ENVELOPE");
      expect([checked.code, checked.stdout.split("\n")[0]], said(checked)).toEqual([1, `VERDICT NO-GO ${head}`]);
      const [attempt, line] = await journalLines(repo);
      const record = await keptJson(repo, line?.["record"]);
      expect(record["envelope"]).toMatchObject({ facts_sha256: sha256(facts) });
      expect(record["envelope"]).toEqual(await keptJson(repo, attempt?.["envelope"]));
      // As without the memory: the medium finding is to settle, and nothing else.
      expect(record["result"]).toMatchObject({ verdict: "NO-GO", blocking: [], to_settle: ["R1-1"], accepted: [], low: [], not_covered: [], came_back: [] });
    });
  });

  it("REQ-070/S-4/AC-5 gives them to the session of a run, and none to a trial on the same commits", async () => {
    await withRun({ acts: [SOUND] }, async (repo) => {
      await keepWithdrawn(repo, 8, 10, [medium("Withdrawn once")]);
      const outcome = await repo.start();
      // The list alone changes no result.
      expect(outcome.code, outcome.said).toBe(0);
      const trial = await reviewed(repo, "one", repo.head);
      expect(trial.record, JSON.stringify(trial)).not.toBeNull();

      const [run, other] = (await repo.sessions()).map(({ input }) => memoryOf(input["facts.json"] ?? ""));
      expect(run).toMatchObject({ note: NOTE, journals_left_out: 0, findings: [{ pr: 8, file: GUIDE_FILE, title: "Withdrawn once" }] });
      expect(other).toBeUndefined();
      expect(await repo.sessions()).toHaveLength(2);
    });
  });
});

/** The text of `file` in `commit`, with its last line end. */
function readFileOf(root: string, commit: string, file: string): Promise<string> {
  return Promise.resolve(execFileSync("git", ["show", `${commit}:${file}`], { cwd: root, encoding: "utf8" }));
}

function asFinding(value: object): Parameters<typeof findingPrint>[0] {
  return value as Parameters<typeof findingPrint>[0];
}

/** The end of a command of the real entry point, as `notRefused` reads it. */
function asRefusal(result: Parameters<typeof said>[0]): { readonly code: number; readonly said: string } {
  return { code: result.code, said: said(result) };
}

/** Pushes a planted head that holds the sheet of the real case under another name; returns the planted case with it. */
async function leakSheet(repo: CompareRepo): Promise<Json> {
  const sheet = setFiles([repo.real])[`cases/${REAL}.json`] ?? "";
  return { ...repo.planted, head: await pushPlanted(repo, repo.main, { "docs/leak.md": sheet }) };
}
