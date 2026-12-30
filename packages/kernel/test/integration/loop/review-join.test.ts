import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nextReview, stateNow } from "../../../src/check/review-journal.ts";
import { loadJournal } from "../../../src/loop/review-journal.ts";
import type { Json } from "../../support/review-file.ts";
import { sha256 } from "../../support/review-journal.ts";
import {
  CHANGED_GATES,
  decidedJournal,
  DUE,
  DUE_COMMAND,
  GATES_FILE,
  goJournal,
  JOINED_GATES,
  KERNEL_FILE,
  OTHER_FILE,
  otherKernels,
  OURS_END,
  source,
  SOURCE_FILE,
  SPLIT_FOLDER,
  textSha,
  THEIR_GATES,
  unionEverywhere,
  withKeep,
  type KeepRepo,
} from "../../support/review-keep.ts";
import { chainFaults, journalLines, said } from "../../support/review-records.ts";
import { git } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

const THEIRS_END = "export const quarter = 4;\n";
const BOTH_ENDS = source({ end: `${OURS_END}${THEIRS_END}` });
const NEW_TEXT = "# Other\nThe change does not touch it.\n";
const KEPT_KEYS = ["at", "format", "from", "head", "joined", "kind", "main", "previous", "replays", "report", "seq"];

type KeepOptions = Parameters<KeepRepo["keep"]>[1];

/** Expects exit code 1 with a problem `code` that holds each of `names`, and no byte written beside the journal. */
async function expectRefused(repo: KeepRepo, name: string, head: string, code: string, names: readonly string[] = [], options: KeepOptions = {}): Promise<void> {
  const before = await repo.keptFiles();
  const result = await repo.keep(head, options);
  expect(result.code, `${name}: ${said(result)}`).toBe(1);
  const problem = said(result).split("\n").find((line) => line.startsWith(`${code} `));
  expect(problem, `${name}: ${said(result)}`).toBeDefined();
  for (const text of names) expect(problem, name).toContain(text);
  expect(result.stdout, name).not.toContain("kept GO");
  expect(await repo.keptFiles(), name).toEqual(before);
}

/** Expects that `head` keeps the GO of the reviewed head; returns the new entry and the lines of its report. */
async function expectKept(repo: KeepRepo, head: string, options: KeepOptions = {}): Promise<{ readonly entry: Json; readonly report: readonly string[] }> {
  const before = await journalLines(repo);
  const result = await repo.keep(head, options);
  expect(result.code, said(result)).toBe(0);
  expect(result.stdout).toBe(`kept GO ${head} from ${repo.reviewed}\n`);
  const lines = await journalLines(repo);
  expect(lines.slice(0, -1)).toEqual(before);
  expect(await chainFaults(repo)).toEqual([]);
  const entry = lines.at(-1) ?? {};
  expect(entry).toMatchObject({ kind: "kept", from: repo.reviewed, head, main: await git(["rev-parse", "origin/main"], repo.root) });
  expect(Object.keys(entry).sort()).toEqual(KEPT_KEYS);
  expect(entry["report"]).toMatchObject({ name: `kept-${String(lines.length)}.txt` });
  const report = (await readFile(join(repo.kept, `kept-${String(lines.length)}.txt`), "utf8")).trimEnd().split("\n");
  expect(report.slice(0, 2)).toEqual([`VERDICT GO ${head}`, `kept from ${repo.reviewed}`]);
  return { entry, report };
}

const replaysAsked = async (repo: KeepRepo): Promise<unknown[]> => (await repo.calls()).flatMap((call) => ("replays" in call ? [call.replays] : []));

/** A merge of `main` that joins the state record with exactly the lines of both sides, published. */
async function wellJoined(repo: KeepRepo): Promise<string> {
  const theirs = await repo.commit(repo.main, THEIR_GATES);
  const head = await repo.joinMain(theirs, { [GATES_FILE]: JOINED_GATES });
  await repo.publish(head, theirs);
  return head;
}

/** An automatic merge of `main`, which changed other lines of the source file too, published. */
async function automatic(repo: KeepRepo): Promise<{ readonly head: string; readonly main: string }> {
  const main = await repo.commit(repo.main, { [OTHER_FILE]: NEW_TEXT, [SOURCE_FILE]: source({ first: "// One line more.\nexport const whole = 1;\n" }) });
  const head = await repo.joinMain(main);
  await repo.publish(head, main);
  return { head, main };
}

describe("REQ-069/S-1 fx review keep", () => {
  it("REQ-069/S-1/AC-3 keeps the GO for an automatic merge of main, then for a second one, and never twice for one head", async () => {
    await withKeep(async (repo) => {
      const { reviewed } = repo;
      const [before] = (await journalLines(repo)).filter((line) => line["kind"] === "record").map((line) => String(line["head"]));
      await repo.journal(goJournal(before ?? "", reviewed, { envelope: { merge_base: repo.main, text_sha256: await textSha(repo) } }));

      const first = await automatic(repo);
      const one = await expectKept(repo, first.head);
      expect(one.entry["joined"]).toEqual([]);
      expect(one.entry["replays"]).toMatchObject([{ id: DUE, head: first.head, purpose: "correction", on_head: { result: "gone" }, on_other: null, accepted: true }]);
      // The review text and the schema of `main` are those of the record, and no file was joined by hand.
      expect(one.report).toHaveLength(2);

      const later = await repo.commit(first.main, { "docs/later.md": "# Later\n" });
      const second = await repo.joinMain(later, {}, first.head);
      await repo.publish(second, later);
      const two = await expectKept(repo, second);
      expect(two.entry["joined"]).toEqual([]);
      // Only the closed finding whose proof was accepted runs again, once for each head, on an installed copy: the review was one of code.
      const asked = [{ command: DUE_COMMAND, state: "head" }];
      expect(await replaysAsked(repo)).toEqual([asked, asked]);
      expect((await repo.calls()).filter((call) => "args" in call && call.args[1] === "installed" && call.args[2] === second)).not.toEqual([]);

      await expectRefused(repo, "the same head again", second, "REVIEW_NOTHING_TO_KEEP");
    });
  });

  it("REQ-069/S-1/AC-3 runs the proofs on an installed copy when the only code file of the last review was put back, and on none without one", async () => {
    await withKeep(async (repo) => {
      const [before = ""] = (await journalLines(repo)).filter((line) => line["kind"] === "record").map((line) => String(line["head"]));
      const { head } = await automatic(repo);
      const guide = { path: "docs/guide.md", kind: "document", change: "modified" };
      for (const [files, installed] of [
        [[guide, { path: SOURCE_FILE, kind: "code", change: "reverted" }], true],
        [[guide], false],
      ] as const) {
        await repo.journal(goJournal(before, repo.reviewed, { envelope: { merge_base: repo.main, review_kind: "documents", changed_files: files } }));
        await expectKept(repo, head);
        expect(await replaysAsked(repo)).toHaveLength(1);
        expect((await repo.calls()).some((call) => "args" in call && call.args[1] === "installed" && call.args[2] === head)).toBe(installed);
      }
    });
  });

  it("REQ-069/S-1/AC-3 writes an entry that the journal reads, that changes no verdict and no round, and that breaks with one key more", async () => {
    await withKeep(async (repo) => {
      const { head } = await automatic(repo);
      const { entry } = await expectKept(repo, head);
      const read = await loadJournal(repo.kept);
      if ("problems" in read) throw new Error(read.problems.map((item) => item.message).join("\n"));
      expect(read.entries.at(-1)).toEqual(entry);
      expect(stateNow(read.entries, repo.reviewed)).toMatchObject({ verdict: "GO", since: 2 });
      expect(stateNow(read.entries, head)).toHaveProperty("none");
      expect(nextReview(read.entries, head)).toEqual({ round: 3, attempt: 1 });

      const journal = join(repo.kept, "journal.jsonl");
      const text = await readFile(journal, "utf8");
      const lines = text.trimEnd().split("\n");
      await writeFile(journal, `${[...lines.slice(0, -1), JSON.stringify({ ...entry, more: true })].join("\n")}\n`);
      expect(await loadJournal(repo.kept)).toMatchObject({ problems: [{ code: "REVIEW_JOURNAL_BROKEN" }] });

      // The report is checked as the files of a record.
      await writeFile(journal, text);
      const report = String((entry["report"] as Json)["name"]);
      expect(sha256(await readFile(join(repo.kept, report)))).toBe((entry["report"] as Json)["sha256"]);
      await writeFile(join(repo.kept, report), `VERDICT GO ${"a1".repeat(20)}\n`);
      expect(await loadJournal(repo.kept)).toMatchObject({ problems: [{ code: "REVIEW_JOURNAL_BROKEN" }] });
    });
  });

  it("REQ-069/S-1/AC-4 keeps the GO when a state record alone was joined by hand, with exactly the lines of both sides", async () => {
    await withKeep(async (repo) => {
      const { entry, report } = await expectKept(repo, await wellJoined(repo));
      expect(entry["joined"]).toEqual([GATES_FILE]);
      expect(report[2]).toContain(GATES_FILE);
      // The record names another review text than the one of `main`.
      expect(report.slice(3).join("\n")).toMatch(/\b(text|schema)\b/i);
    });
  });

  it("REQ-069/S-1/AC-4 drops the GO for a changed line of the record, and for another file changed beside a sound join", async () => {
    await withKeep(async (repo) => {
      const theirs = await repo.commit(repo.main, THEIR_GATES);
      const cases = [
        ["one line of the record changed", { [GATES_FILE]: CHANGED_GATES }, GATES_FILE],
        ["one line of a source file changed", { [GATES_FILE]: JOINED_GATES, [SOURCE_FILE]: source({ first: "export const half = 2;\n", end: OURS_END }) }, SOURCE_FILE],
        ["one line of a document changed", { [GATES_FILE]: JOINED_GATES, [OTHER_FILE]: NEW_TEXT }, OTHER_FILE],
      ] as const;
      for (const [name, files, path] of cases) {
        const head = await repo.joinMain(theirs, files);
        await repo.publish(head, theirs);
        await expectRefused(repo, name, head, "REVIEW_NOT_KEPT", [head, path]);
      }

      // git says that the folder is split in the messages only, beside the conflict of the record.
      const added = await repo.commit(theirs, { [`${SPLIT_FOLDER}/new.md`]: "# New\n" });
      const split = await repo.joinMain(added, { [GATES_FILE]: JOINED_GATES });
      await repo.publish(split, added);
      await expectRefused(repo, "a folder split in two", split, "REVIEW_NOT_KEPT", [split, SPLIT_FOLDER]);
    });
  });

  it("REQ-069/S-1/AC-4 drops the GO for a source file joined by hand, also when each setting of git hides the conflict", async () => {
    await withKeep(async (repo) => {
      const theirs = await repo.commit(repo.main, { ...THEIR_GATES, [SOURCE_FILE]: source({ end: THEIRS_END }) });
      const head = await repo.joinMain(theirs, { [GATES_FILE]: JOINED_GATES, [SOURCE_FILE]: BOTH_ENDS });
      await repo.publish(head, theirs);
      await expectRefused(repo, "a source file joined by hand", head, "REVIEW_NOT_KEPT", [head, SOURCE_FILE]);

      const env = await unionEverywhere(repo);
      // With these settings, git alone sees no conflict and gives the tree of this commit.
      const hidden = await run("git", ["merge-tree", "--write-tree", `${head}^1`, `${head}^2`], repo.root, env);
      expect([hidden.code, hidden.stdout.split("\n")[0]], hidden.stderr).toEqual([0, await git(["rev-parse", `${head}^{tree}`], repo.root)]);
      await expectRefused(repo, "a hidden conflict", head, "REVIEW_NOT_KEPT", [head, SOURCE_FILE], { env });
    });
  });

  it("REQ-069/S-1/AC-5 refuses the proof of a kernel that is not the one of main, and runs nothing", async () => {
    await withKeep(async (repo) => {
      const head = await wellJoined(repo);
      for (const [name, kernel] of Object.entries(await otherKernels(repo))) await expectRefused(repo, name, head, "REVIEW_KERNEL", [], { kernel });

      const url = await git(["remote", "get-url", "origin"], repo.root);
      await git(["remote", "set-url", "origin", repo.path("nowhere.git")], repo.root);
      await expectRefused(repo, "a remote that cannot be fetched", head, "REVIEW_GIT");
      await git(["remote", "set-url", "origin", url], repo.root);
      await repo.pull({ isCrossRepository: true });
      await expectRefused(repo, "a branch of another repository", head, "REVIEW_FOREIGN");
      await repo.pull({ isCrossRepository: false });
      expect(await repo.calls()).toEqual([]);

      // An ignored file does not change the kernel.
      await mkdir(join(repo.kernel, "node_modules"));
      await writeFile(join(repo.kernel, "node_modules/tool.js"), "\n");
      await expectKept(repo, head);
    });
  });

  it("REQ-069/S-1/AC-5 is refused inside an agent run", async () => {
    await withKeep(async (repo) => {
      await expectRefused(repo, "an agent run", await wellJoined(repo), "ACTOR_AGENT_RUN", [], { env: { FX_AGENT_RUN: "1" } });
      expect(await repo.calls()).toEqual([]);
    });
  });

  it("REQ-069/S-1/AC-6 drops the GO for a commit of the author, a branch that is not on main, and a main that holds a part of the change", async () => {
    await withKeep(async (repo) => {
      const { main, reviewed } = repo;
      const own = await repo.commit(reviewed, { [OTHER_FILE]: NEW_TEXT });
      await repo.publish(own, main);
      await expectRefused(repo, "a commit of the author", own, "REVIEW_NOT_KEPT", [own]);

      const branch = await repo.commit(main, { [OTHER_FILE]: NEW_TEXT });
      const foreign = await repo.joinMain(branch);
      await repo.publish(foreign, main);
      await expectRefused(repo, "a branch that is not on main", foreign, "REVIEW_NOT_KEPT", [foreign]);

      const part = await repo.commit(main, { [SOURCE_FILE]: source({ end: OURS_END }) });
      const joined = await repo.joinMain(part);
      await repo.publish(joined, part);
      await expectRefused(repo, "a main that holds a part of the change", joined, "REVIEW_NOT_KEPT", [SOURCE_FILE]);
    });
  });

  it("REQ-069/S-1/AC-6 has nothing to keep for the reviewed head, for a record made by hand and for a decision of the user", async () => {
    await withKeep(async (repo) => {
      const { reviewed, main } = repo;
      await repo.publish(reviewed, main);
      await expectRefused(repo, "the reviewed head", reviewed, "REVIEW_NOTHING_TO_KEEP");

      const { head } = await automatic(repo);
      const [before] = (await journalLines(repo)).filter((line) => line["kind"] === "record").map((line) => String(line["head"]));
      await repo.journal(goJournal(before ?? "", reviewed, { first: "hand", envelope: { merge_base: repo.main } }));
      await expectRefused(repo, "a first round by hand", head, "REVIEW_NOTHING_TO_KEEP");
      await repo.journal(decidedJournal(reviewed));
      await expectRefused(repo, "a finding that the user let pass", head, "REVIEW_NOTHING_TO_KEEP");
    });
  });

  it("REQ-069/S-1/AC-6 drops the GO when the proof of a closed finding is not gone on the new head", async () => {
    await withKeep(async (repo) => {
      const { head } = await automatic(repo);
      for (const answer of ["still there", "cannot tell", "nothing"] as const) await expectRefused(repo, answer, head, "REVIEW_NOT_KEPT", [DUE], { answer });
      expect(await replaysAsked(repo)).toHaveLength(3);
    });
  });

  it("REQ-069/S-1/AC-6 gives exit code 1 for a folder, a lock and a journal that cannot be used", async () => {
    await withKeep(async (repo) => {
      const { head } = await automatic(repo);
      await expectRefused(repo, "no folder of the records", head, "REVIEW_RECORDS_FOLDER", [], { env: { FX_REVIEW_RECORDS: repo.path("nowhere") } });

      // This process runs, so the lock is held.
      await writeFile(join(repo.kept, "lock"), `${String(process.pid)}\n`);
      await expectRefused(repo, "another command writes", head, "REVIEW_BUSY");
      await writeFile(join(repo.kept, "lock"), "");

      const journal = join(repo.kept, "journal.jsonl");
      await writeFile(journal, (await readFile(journal, "utf8")).replace('"round":1', '"round":2'));
      await expectRefused(repo, "a changed journal", head, "REVIEW_JOURNAL_BROKEN");
    });
  });

  it("REQ-069/S-1/AC-5 refuses a changed kernel file that a clean filter of git hides", async () => {
    await withKeep(async (repo) => {
      const head = await wellJoined(repo);
      const clone = repo.path("kernel");
      const file = join(clone, KERNEL_FILE);
      const committed = await readFile(file, "utf8");
      await writeFile(join(clone, ".git/info/attributes"), "*.ts filter=hide\n");
      await git(["config", "filter.hide.clean", "git show HEAD:%f"], clone);
      await writeFile(file, committed.replace("n / 2", "n * 2"));
      expect(await readFile(file, "utf8")).not.toBe(committed);
      // git itself sees no change.
      expect(await git(["status", "--porcelain"], clone)).toBe("");
      await expectRefused(repo, "a hidden change", head, "REVIEW_KERNEL");
      expect(await repo.calls()).toEqual([]);
    });
  });

  it("REQ-069/S-1/AC-6 drops the GO when main merged the first commits of the change, even reverted, and with exit code 1 when the proofs cannot start", async () => {
    await withKeep(async (repo) => {
      const { main, reviewed } = repo;
      const author = repo.path("author");
      const first = await git(["rev-parse", `${reviewed}^`], author);
      const taken = await repo.joinMain(first, {}, main);
      const revertOf = (tip: string): Promise<string> => git(["commit-tree", `${main}^{tree}`, "-p", tip, "-m", "revert"], author);
      const reverted = await revertOf(taken);
      /** What `keep` did with a new journal: every case is seen, also after one that fails. */
      const outcome = async (head: string): Promise<Json> => {
        await repo.journal();
        const before = await repo.keptFiles();
        const result = await repo.keep(head);
        const same = JSON.stringify(await repo.keptFiles()) === JSON.stringify(before);
        return { exit: result.code, notKept: said(result).includes("REVIEW_NOT_KEPT "), kept: result.stdout.includes("kept GO"), same };
      };
      const outcomes: Record<string, Json> = {};
      for (const [name, tip] of [["merged", taken], ["reverted", reverted], ["moved forward, then reverted", await revertOf(first)]] as const) {
        const head = await repo.joinMain(tip);
        await repo.publish(head, tip);
        outcomes[name] = await outcome(head);
      }

      const { head } = await automatic(repo);
      await mkdir(join(repo.root, ".factory/security"), { recursive: true });
      await writeFile(join(repo.root, ".factory/security/secret-scan-allow.yaml"), "format: [\n");
      // The story gives no code for this refusal, only its exit code.
      const { exit, kept, same } = await outcome(head);
      const refused = { exit: 1, kept: false, same: true };
      expect({ ...outcomes, "a bad list of allowed secrets": { exit, kept, same } }).toEqual({
        merged: { ...refused, notKept: true },
        reverted: { ...refused, notKept: true },
        "moved forward, then reverted": { ...refused, notKept: true },
        "a bad list of allowed secrets": refused,
      });
    });
  });
});
