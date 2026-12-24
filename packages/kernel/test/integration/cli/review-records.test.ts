import { appendFile, chmod, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Json } from "../../support/review-file.ts";
import {
  about,
  chainFaults,
  checkArgs,
  closing,
  correct,
  GUIDE_FILE,
  journalLines,
  keptJson,
  nothingFound,
  outOf,
  PR,
  prepareArgs,
  printsOf,
  refusal,
  said,
  TITLE,
  under,
  withPull,
  type Env,
  type PullRepo,
} from "../../support/review-records.ts";
import { git } from "../../support/story-repo.ts";

const kinds = async (repo: PullRepo): Promise<unknown[]> => (await journalLines(repo)).map((line) => line["kind"]);

/** Runs `fx review <args>` and expects a refusal with `code` that adds no line to the journal. */
async function expectRefusal(repo: PullRepo, name: string, args: readonly string[], code: string, exit: number, env: Env = {}): Promise<void> {
  const before = await journalLines(repo);
  const refused = await repo.review(args, env);
  expect(said(refused), name).toMatch(new RegExp(`\\b${code}\\b`));
  expect(refused.stdout, name).not.toContain("VERDICT");
  expect(refused.code, name).toBe(exit);
  expect(await journalLines(repo), name).toEqual(before);
}

/** Writes sound answers to both findings of round 1, corrected by `commit`; returns the arguments of `answer`. */
async function answerArgs(repo: PullRepo, commit: string): Promise<string[]> {
  const prints = await printsOf(repo);
  expect([...prints.keys()].sort()).toEqual(["R1-1", "R1-2"]);
  const answers = [...prints].map(([id, print]) => ({ id, print, answer: "corrected", commit, changed: "The line says what the source does." }));
  await writeFile(repo.path("given/answers.json"), JSON.stringify({ format: 1, answers }));
  return ["answer", ...about(commit), "--file", repo.path("given/answers.json")];
}

describe("REQ-068/S-2 the records of a pull request", () => {
  it("REQ-068/S-2/AC-4 goes from a NO-GO to a GO by the commands, with the round computed and each attempt kept", async () => {
    await withPull(async (repo) => {
      const { root, head, kept, review, push } = repo;
      const main = await git(["rev-parse", "origin/main"], root);
      expect(await repo.answered(await prepareArgs(repo, head, "one"))).toMatchObject({ ok: true, problems: [], round: 1, attempt: 1 });
      const [attempt, ...none] = await journalLines(repo);
      expect(none).toEqual([]);
      expect(attempt).toMatchObject({ format: 1, seq: 1, previous: null, kind: "attempt", round: 1, attempt: 1, head });
      const envelope = await keptJson(repo, attempt?.["envelope"]);
      expect(envelope).toEqual(JSON.parse(await readFile(join(outOf(repo, "one"), "envelope.json"), "utf8")));
      expect(envelope).toMatchObject({ pr: PR, title: TITLE, trial: false, round: 1, head, main });

      // The tip of main moves during the session, and the clone knows it.
      await push("main", { "docs/other.md": "Another change of main.\n" });
      await git(["fetch", "-q", "origin"], root);
      const refused = await review(await checkArgs(repo, head, "one", refusal()));
      expect([refused.code, refused.stdout.split("\n")[0]], said(refused)).toEqual([1, `VERDICT NO-GO ${head}`]);
      expect(await kinds(repo)).toEqual(["attempt", "record"]);
      await expectRefusal(repo, "another file for the same attempt", await checkArgs(repo, head, "one", nothingFound()), "REVIEW_ATTEMPT", 2);

      const corrected = await correct(repo);
      await expectRefusal(repo, "the new head before its attempt", await checkArgs(repo, corrected, "one", nothingFound()), "REVIEW_ATTEMPT", 2);
      await expectRefusal(repo, "a new round without answers", await prepareArgs(repo, corrected, "early"), "REVIEW_ANSWER", 1);
      await repo.answered(await answerArgs(repo, corrected));

      expect(await repo.answered(await prepareArgs(repo, corrected, "two"))).toMatchObject({ round: 2, attempt: 1 });
      expect(await under(outOf(repo, "two"))).toEqual(expect.arrayContaining(["answers.json", "correction.diff", "previous-1.json"]));
      const passed = await review(await checkArgs(repo, corrected, "two", closing()));
      expect([passed.code, passed.stdout.split("\n")[0]], said(passed)).toEqual([0, `VERDICT GO ${corrected}`]);

      expect(await kinds(repo)).toEqual(["attempt", "record", "answers", "attempt", "record"]);
      expect(await chainFaults(repo)).toEqual([]);
      const records = (await journalLines(repo)).filter((line) => line["kind"] === "record");
      const contents: Json[] = [];
      for (const line of records) contents.push(await keptJson(repo, line["record"]));
      expect(contents.map((content) => content["made_by"])).toEqual(["hand", "hand"]);
      expect(contents[0]?.["envelope"]).toEqual(envelope);

      const status = await review(["status", "--pr", String(PR)]);
      expect(status.stdout.split("\n"), said(status)).toContain(`VERDICT GO ${corrected}`);
      expect(status.code).toBe(0);
      await expectRefusal(repo, "a third round after the GO", await prepareArgs(repo, corrected, "three"), "REVIEW_DONE", 1);

      expect((await stat(kept)).mode & 0o777).toBe(0o700);
      for (const name of await under(kept)) expect((await stat(join(kept, name))).mode & 0o777, name).toBe(0o600);
    });
  });

  it("REQ-068/S-2/AC-4 refuses a pull request that is not ours to review, and writes no file", async () => {
    await withPull(async (repo) => {
      const { root, head, pull, path } = repo;
      const args = await prepareArgs(repo, head, "one");
      const nothing = async (name: string): Promise<void> => {
        expect([await under(repo.records), await under(path("prepared"))], name).toEqual([[], ["one"]]);
      };
      const usual = { isCrossRepository: false, state: "OPEN", baseRefName: "main", headRefOid: head };
      for (const [name, changes, code] of [
        ["another repository", { isCrossRepository: true, headRepositoryOwner: { login: "mallory" } }, "REVIEW_FOREIGN"],
        ["closed", { state: "CLOSED" }, "REVIEW_PULL"],
        ["merged", { state: "MERGED" }, "REVIEW_PULL"],
        ["another base", { baseRefName: "release" }, "REVIEW_PULL"],
        ["another head", { headRefOid: await git(["rev-parse", "HEAD"], root) }, "REVIEW_PULL"],
      ] as const) {
        await pull({ ...usual, ...changes });
        await expectRefusal(repo, name, args, code, 2);
        await nothing(name);
      }
      await pull(usual);
      await expectRefusal(repo, "inside an agent run", args, "ACTOR_AGENT_RUN", 1, { FX_AGENT_RUN: "1" });
      await nothing("inside an agent run");
      const absent = ["prepare", ...about(head), "--facts", path("given/facts.json"), "--out", path("absent/input")];
      await expectRefusal(repo, "a folder that cannot be made", absent, "REVIEW_[A-Z]+", 2);
    });
  });

  it("REQ-068/S-2/AC-4 refuses a folder of records that is absent, relative, a link, in a clone or open to others", async () => {
    await withPull(async (repo) => {
      const { root, head, records, path } = repo;
      const args = await prepareArgs(repo, head, "one");
      await symlink(records, path("link"));
      await mkdir(path("open"));
      await chmod(path("open"), 0o750);
      await mkdir(join(root, "records"), { mode: 0o700 });
      const before = await under(path(""));
      for (const [name, folder] of [
        ["no folder", ""],
        ["a relative path", "../records"],
        ["a link", path("link")],
        ["a link that ends with a slash", `${path("link")}/`],
        ["a link that ends with a slash and a dot", `${path("link")}/.`],
        ["inside a git work tree", join(root, "records")],
        ["rights for other users", path("open")],
      ] as const) {
        await expectRefusal(repo, name, args, "REVIEW_RECORDS_FOLDER", 2, { FX_REVIEW_RECORDS: folder });
        // Git may have fetched; nothing else is new.
        const outside = (names: readonly string[]): string[] => names.filter((file) => !file.startsWith("demo/.git/"));
        expect(outside(await under(path(""))), name).toEqual(outside(before));
      }
    });
  });

  it("REQ-068/S-2/AC-4 writes over the files of a command that stopped before its line, and stops at a broken journal", async () => {
    await withPull(async (repo) => {
      const { head, kept, review } = repo;
      const stopped = await review(await prepareArgs(repo, head, "stopped"));
      expect(stopped.code, said(stopped)).toBe(0);
      // As after a stop between the files and the line, with a file cut short.
      const [line] = await journalLines(repo);
      await rm(join(kept, "journal.jsonl"));
      const name = String((line?.["envelope"] as Json)["name"]);
      await writeFile(join(kept, name), "{");

      expect(await repo.answered(await prepareArgs(repo, head, "one"))).toMatchObject({ round: 1, attempt: 1 });
      expect(await chainFaults(repo)).toEqual([]);
      const refused = await review(await checkArgs(repo, head, "one", refusal()));
      expect(refused.code, said(refused)).toBe(1);

      const record = (await journalLines(repo)).at(-1)?.["record"];
      await appendFile(join(kept, String((record as Json)["name"])), " ");
      await expectRefusal(repo, "status", ["status", "--pr", String(PR)], "REVIEW_JOURNAL_BROKEN", 2);
      await expectRefusal(repo, "prepare", await prepareArgs(repo, head, "two"), "REVIEW_JOURNAL_BROKEN", 2);
    });
  });

  it("REQ-068/S-2/AC-4 answers and prepares in a new clone after a correction that replaced the reviewed commit", async () => {
    await withPull(async (repo) => {
      const { root, head, path, review } = repo;
      const [author, remote] = [path("author"), path("origin.git")];
      // As GitHub does, the remote gives a commit that is asked by its id.
      await git(["config", "uploadpack.allowAnySHA1InWant", "true"], remote);
      await repo.answered(await prepareArgs(repo, head, "one"));
      const refused = await review(await checkArgs(repo, head, "one", refusal()));
      expect(refused.code, said(refused)).toBe(1);

      await git(["checkout", "-q", "-f", "change"], author);
      await writeFile(join(author, GUIDE_FILE), "# Guide\nHalve every number that is even.\n");
      await git(["commit", "-q", "-a", "--amend", "-m", "corrected"], author);
      await git(["push", "-q", "-f", "origin", "change", `change:refs/pull/${String(PR)}/head`], author);
      const corrected = await git(["rev-parse", "change"], author);
      await repo.pull({ headRefOid: corrected });
      const answer = await answerArgs(repo, corrected);
      const first = await review(answer);
      expect(first.code, `the first clone: ${said(first)}`).toBe(0);

      // A clone by URL holds the commits of the branches only, so not the replaced one.
      await rm(root, { recursive: true });
      await git(["clone", "-q", `file://${remote}`, root], path(""));
      const second = await review(answer);
      expect.soft(second.code, `answer in the new clone: ${said(second)}`).toBe(0);
      const prepared = await review(await prepareArgs(repo, corrected, "two"));
      expect.soft(prepared.code, `prepare in the new clone: ${said(prepared)}`).toBe(0);
    });
  });
});
