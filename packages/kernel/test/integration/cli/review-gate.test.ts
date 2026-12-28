import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pushCases } from "../../support/review-compare.ts";
import type { Json } from "../../support/review-file.ts";
import { documentsJournal, everything, fetched, FIRST, GATE, keptByHand, PROJECT, SECOND, settingsText, watchedGh, withGate, type GateRepo } from "../../support/review-gate.ts";
import { CHANGED_GATES, GATES_FILE, goJournal, JOINED_GATES, THEIR_GATES, withKeep, type KeepRepo } from "../../support/review-keep.ts";
import { GUIDE_FILE, said, type Env } from "../../support/review-records.ts";
import { git } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

/** Runs the command in text and with `--json`, expects the same answer from both and nothing changed or called; returns the line. */
async function answered(repo: KeepRepo, head: string, exit: number, env: Env = {}): Promise<string> {
  const gh = await watchedGh(repo);
  const before = await everything(repo);
  const text = await repo.gate(head, { env: { ...gh.env, ...env } });
  expect(text.stdout, said(text)).toMatch(/^REVIEW GATE (closed|pass|refused) \S.*\n$/);
  expect(text.code, said(text)).toBe(exit);

  const json = await repo.gate(head, { json: true, env: { ...gh.env, ...env } });
  const { answer, why } = JSON.parse(json.stdout) as Json;
  expect(`REVIEW GATE ${String(answer)} ${String(why)}\n`).toBe(text.stdout);
  expect(json.code, said(json)).toBe(exit);

  expect(await everything(repo)).toEqual(before);
  expect([await gh.asked(), await repo.calls()]).toEqual(["", []]);
  return text.stdout.trimEnd();
}

/** A merge of a new `main` in the reviewed head, whose state record is `gates`; the clone gets both. */
async function joined(repo: GateRepo, gates: string): Promise<{ readonly head: string; readonly main: string }> {
  const main = await repo.commit(repo.tip, THEIR_GATES);
  const head = await repo.joinMain(main, { [GATES_FILE]: gates });
  await repo.publish(head, main);
  await fetched(repo);
  return { head, main };
}

const lacks = async (repo: KeepRepo, commit: string): Promise<boolean> => (await run("git", ["cat-file", "-e", `${commit}^{commit}`], repo.root)).code !== 0;

describe("REQ-069/S-2 fx review gate", () => {
  it("REQ-069/S-2/AC-4 reads the threshold from main alone, never from the disk or the change", async () => {
    await withKeep(async (repo) => {
      const main = await repo.commit(repo.main, { [PROJECT]: settingsText() });
      const head = await repo.commit(repo.reviewed, { [PROJECT]: settingsText({ gate: GATE }) });
      await repo.publish(head, main);
      await fetched(repo);
      await writeFile(join(repo.root, PROJECT), settingsText({ gate: GATE }));
      expect(await answered(repo, head, 1)).toBe("REVIEW GATE closed no threshold is decided");

      const wrong = await run(process.execPath, [join(import.meta.dirname, "../../../src/cli/main.ts"), "review", "gate", "--pr", "7"], repo.root);
      expect([wrong.code, wrong.stdout], said(wrong)).toEqual([2, ""]);
      expect(wrong.stderr).toMatch(/--head is missing/);
    });
  });

  it("REQ-069/S-2/AC-4 passes the reviewed change of code, and not one of documents on results of code", async () => {
    await withGate(async (repo) => {
      // One that never started, and a folder that is no comparison.
      await mkdir(join(repo.folder(SECOND), "runs"), { recursive: true });
      await mkdir(repo.folder("notes"));
      await writeFile(join(repo.folder("notes"), "comparison.json"), "not JSON");
      expect(await answered(repo, repo.reviewed, 0)).toMatch(/^REVIEW GATE pass /);

      const head = await repo.commit(repo.tip, { [GUIDE_FILE]: "# Guide\nHalve an even number.\n" });
      await repo.publish(head, repo.tip);
      await fetched(repo);
      await repo.journal(documentsJournal(head, repo.measured));
      expect(await answered(repo, head, 1)).toBe("REVIEW GATE closed the threshold is not reached");
    });
  });

  it("REQ-069/S-2/AC-5 refuses what cannot be read, and never takes it for an absence", async () => {
    await withGate(async (repo) => {
      const { folder, reviewed, tip } = repo;
      const inSecond = (name: string): string => join(folder(SECOND), name);
      /** A newer comparison under the threshold, where a folder or a file takes the place of `name`. */
      const unreadable = async (name: string, kind: "folder" | "file"): Promise<void> => {
        await repo.compared(SECOND, false);
        await rm(inSecond(name), { recursive: true });
        await (kind === "folder" ? mkdir(inSecond(name)) : writeFile(inSecond(name), "a file\n"));
      };
      const toMain = async (commit: string): Promise<void> => {
        await git(["update-ref", "refs/remotes/origin/main", commit], repo.root);
      };
      const holder = await repo.joinMain(tip);
      await repo.publish(holder, tip);
      await fetched(repo);
      // The remote has both, and the clone has neither.
      const otherSet = await pushCases(repo, { "cases/other.json": "{}" });
      const unknown = await repo.commit(reviewed, { "docs/new.md": "# New\n" });
      await repo.publish(unknown, tip);

      const cases: readonly (readonly [name: string, reason: RegExp, change: () => Promise<{ readonly head?: string; readonly env?: Env } | undefined>])[] = [
        ["no project file on main", /project\.yaml/, async () => { await toMain(repo.main); return undefined; }],
        ["no folder of the records", /FX_REVIEW_RECORDS/, () => Promise.resolve({ env: { FX_REVIEW_RECORDS: "" } })],
        ["a comparison that is not JSON", /JSON|comparison/i, async () => { await writeFile(join(folder(FIRST), "comparison.json"), "{"); return undefined; }],
        ["a comparison.json that is a folder", /EISDIR|comparison/i, async () => { await unreadable("comparison.json", "folder"); return undefined; }],
        ["a labels.json that is a folder", /EISDIR|labels/i, async () => { await unreadable("labels.json", "folder"); return undefined; }],
        ["a copy of a comparison under another name", new RegExp(`${SECOND}.*${FIRST}`), async () => { await cp(folder(FIRST), folder(SECOND), { recursive: true }); return undefined; }],
        ["a file in place of runs", /ENOTDIR|runs/i, async () => { await unreadable("runs", "file"); return undefined; }],
        ["an entry with a key more", /journal/i, async () => { await keptByHand(repo, holder, tip, { more: true }); return undefined; }],
        ["the commit of the set absent", new RegExp(otherSet), async () => { await repo.compared(FIRST, true, { set_commit: otherSet }); return undefined; }],
        ["the head absent", new RegExp(unknown), () => Promise.resolve({ head: unknown })],
        ["a head that main holds", /origin\/main holds the head already/, async () => { await toMain(holder); return undefined; }],
        ["the tip of main as the head", /origin\/main holds the head already/, () => Promise.resolve({ head: tip })],
      ];
      for (const [name, reason, change] of cases) {
        await repo.reset();
        // Each change is the only one: without it the gate passes.
        expect(await answered(repo, reviewed, 0), name).toMatch(/^REVIEW GATE pass /);
        const { head = reviewed, env = {} } = (await change()) ?? {};
        const line = await answered(repo, head, 1, env);
        expect(line, name).toMatch(/^REVIEW GATE refused /);
        expect(line, name).toMatch(reason);
      }
      expect([await lacks(repo, otherSet), await lacks(repo, unknown)]).toEqual([true, true]);
    });
  });

  it("REQ-069/S-2/AC-5 believes no entry written by hand: it makes the proof of the join again", async () => {
    await withGate(async (repo) => {
      const sound = await joined(repo, JOINED_GATES);
      await keptByHand(repo, sound.head, sound.main, { joined: [GATES_FILE] });
      expect(await answered(repo, sound.head, 0)).toBe(`REVIEW GATE pass GO kept from ${repo.reviewed}`);

      await repo.reset();
      const changed = await joined(repo, CHANGED_GATES);
      await keptByHand(repo, changed.head, changed.main, { joined: [GATES_FILE] });
      const line = await answered(repo, changed.head, 1);
      expect(line).toMatch(/^REVIEW GATE refused /);
      expect(line).toMatch(/gates\.jsonl|join|merge/i);

      // The clone lacks the commit that the review was measured from.
      await repo.reset();
      const absent = "12".repeat(20);
      const again = await joined(repo, JOINED_GATES);
      await repo.journal(goJournal(await git(["rev-parse", `${repo.reviewed}~2`], repo.root), repo.reviewed, { each: repo.measured, envelope: { merge_base: absent } }));
      await keptByHand(repo, again.head, again.main, { joined: [GATES_FILE] });
      expect(await answered(repo, again.head, 1)).toBe(`REVIEW GATE refused the clone has no commit ${absent}`);

      // `main` took the first commits of the branch as they are, then reverted them.
      await repo.reset();
      const author = repo.path("author");
      const main = await git(["commit-tree", `${repo.tip}^{tree}`, "-p", `${repo.reviewed}^`, "-m", "revert"], author);
      const head = await repo.joinMain(main);
      await repo.publish(head, main);
      await fetched(repo);
      await keptByHand(repo, head, main);
      expect(await answered(repo, head, 1)).toMatch(/^REVIEW GATE refused .*change/);
    });
  });

  it("REQ-069/S-2/AC-4 does not fetch the head that a partial clone lacks", async () => {
    await withGate(async (repo) => {
      const absent = await repo.commit(repo.reviewed, { "docs/new.md": "# New\n" });
      await repo.publish(absent, repo.tip);
      const settings = [["core.repositoryformatversion", "1"], ["extensions.partialClone", "origin"], ["remote.origin.promisor", "true"]] as const;
      for (const [key, value] of settings) await git(["config", key, value], repo.root);
      // Without the variable, the question itself brings the commit.
      const held = async (): Promise<boolean> => (await run("git", ["cat-file", "-e", absent], repo.root, { GIT_NO_LAZY_FETCH: "1" })).code === 0;
      expect(await answered(repo, repo.reviewed, 0)).toMatch(/^REVIEW GATE pass /);
      expect(await held()).toBe(false);

      const line = await answered(repo, absent, 1);
      expect(line).toMatch(/^REVIEW GATE refused /);
      expect(line).toContain(absent);
      expect(await held()).toBe(false);
    });
  });

  it("REQ-069/S-2/AC-5 refuses a comparison without a sound number of runs, and labels that are JSON but no file of labels", async () => {
    await withGate(async (repo) => {
      const word = async (): Promise<string | undefined> => /^REVIEW GATE (\w+) \S/.exec((await repo.gate(repo.reviewed)).stdout)?.[1];
      const answers: Record<string, string | undefined> = {};
      // A measure that found no defect: under the threshold with its one run.
      await repo.compared(FIRST, false);
      expect(await answered(repo, repo.reviewed, 1)).toBe("REVIEW GATE closed the threshold is not reached");
      for (const runs of [undefined, 0]) {
        await repo.compared(FIRST, false, { runs });
        answers[`runs ${String(runs)}`] = await word();
      }
      for (const text of ["null", "[]", "{}"]) {
        await repo.reset();
        await writeFile(join(repo.folder(FIRST), "labels.json"), text);
        answers[`labels ${text}`] = await word();
      }
      expect(answers).toEqual({ "runs undefined": "refused", "runs 0": "refused", "labels null": "refused", "labels []": "refused", "labels {}": "refused" });
    });
  });

  it("REQ-069/S-2/AC-5 names the commit of origin/main that the clone lacks", async () => {
    await withGate(async (repo) => {
      const absent = "12".repeat(20);
      // `git update-ref` refuses a commit that does not exist.
      await writeFile(join(repo.root, ".git/refs/remotes/origin/main"), `${absent}\n`);
      const line = await answered(repo, repo.reviewed, 1);
      expect(line).toMatch(/^REVIEW GATE refused /);
      expect(line).toContain(absent);
    });
  });
});
