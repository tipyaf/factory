import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { conform } from "../../../src/check/review-shape.ts";
import { buildReview } from "../../../src/loop/review-inputs.ts";
import { reviewSchema, SCHEMA_PATH, schemaText, type Json } from "../../support/review-file.ts";
import { chained, sha256 } from "../../support/review-journal.ts";
import { about, chainFaults, checkArgs, closing, correct, journalLines, keptJson, outOf, prepareArgs, printsOf, refusal, said, TITLE, under, withPull, type PullRepo } from "../../support/review-records.ts";
import { git } from "../../support/story-repo.ts";

const TEXT_FILE = "packages/kernel/playbooks/pull-request-review/review.md";
const TEXT = "Review {{PR}}, round {{ROUND}}, {{HEAD}} on {{BASE}}, kind {{KIND}}, {{FILES}} files, time: {{MINUTES}}.\n";

const ENVELOPE_KEYS = ["model", "effort", "mode", "limit_minutes", "replays_sha256", "since_sha256"];
const RECORD_KEYS = ["sessions", "replays", "model"];
const NO_SETTINGS = { model: null, effort: null, mode: null, limit_minutes: null };

const without = (value: Json, keys: readonly string[]): Json => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

/** The schema as it was before this story. */
function olderSchema(): string {
  const schema = reviewSchema();
  const definitions = schema["$defs"] as Record<string, Json>;
  const older = (name: string, keys: readonly string[]): Json => {
    const { required, properties, ...others } = definitions[name] as { required: string[]; properties: Json };
    return { ...others, required: required.filter((key) => !keys.includes(key)), properties: without(properties, keys) };
  };
  const record = older("record", RECORD_KEYS);
  record["properties"] = { ...(record["properties"] as Json), made_by: { const: "hand" } };
  return JSON.stringify({ ...schema, $defs: { ...definitions, envelope: older("envelope", ENVELOPE_KEYS), record } });
}

/** Writes the kept files and the journal of round 1 again, as they were before this story. Returns the record. */
async function makeOlder(repo: PullRepo): Promise<Json> {
  const [attempt = {}, line = {}] = await journalLines(repo);
  const write = async (file: unknown, text: string): Promise<Json> => {
    const name = String((file as Json)["name"]);
    await writeFile(join(repo.kept, name), text);
    return { name, sha256: sha256(text) };
  };
  const envelope = { ...without(await keptJson(repo, attempt["envelope"]), ENVELOPE_KEYS), schema_sha256: sha256(olderSchema()) };
  const record = { ...without(await keptJson(repo, line["record"]), RECORD_KEYS), envelope };
  const lines = [
    { ...attempt, envelope: await write(attempt["envelope"], JSON.stringify(envelope)) },
    { ...line, record: await write(line["record"], JSON.stringify(record)), schema: await write(line["schema"], olderSchema()) },
  ];
  await writeFile(join(repo.kept, "journal.jsonl"), chained(lines));
  return record;
}

/** Answers both findings of round 1, corrected by `commit`. */
async function answer(repo: PullRepo, commit: string): Promise<void> {
  const answers = [...(await printsOf(repo))].map(([id, print]) => ({ id, print, answer: "corrected", commit, changed: "The line says what the source does." }));
  await writeFile(repo.path("given/answers.json"), JSON.stringify({ format: 1, answers }));
  await repo.answered(["answer", ...about(commit), "--file", repo.path("given/answers.json")]);
}

/** Commits on `main`, and fetches it in the clone. */
async function onMain(repo: PullRepo, files: Readonly<Record<string, string>>): Promise<string> {
  const commit = await repo.push("main", files);
  await git(["fetch", "-q", "origin"], repo.root);
  return commit;
}

describe("REQ-070/S-1 a review by hand", () => {
  it("REQ-070/S-1/AC-5 reads a record kept before, and writes the new keys without a value", async () => {
    await withPull(async (repo) => {
      await repo.answered(await prepareArgs(repo, repo.head, "one"));
      const refused = await repo.review(await checkArgs(repo, repo.head, "one", refusal()));
      expect(refused.code, said(refused)).toBe(1);
      const earlier = await makeOlder(repo);
      expect(await chainFaults(repo)).toEqual([]);

      await onMain(repo, { [TEXT_FILE]: TEXT });
      const corrected = await correct(repo);
      await answer(repo, corrected);
      const prepared = await repo.review(await prepareArgs(repo, corrected, "two"));
      expect(prepared.code, said(prepared)).toBe(0);
      const inputOf = async (name: string): Promise<string> => readFile(join(outOf(repo, "two"), name), "utf8");
      expect(JSON.parse(await inputOf("previous-1.json"))).toMatchObject(earlier);
      const envelope = JSON.parse(await inputOf("envelope.json")) as Json;
      expect(envelope).toMatchObject({ round: 2, attempt: 1, ...NO_SETTINGS });
      // From round 2 on, the two other keys cover the files of the proofs (S-3).
      expect(await under(outOf(repo, "two"))).toEqual(expect.arrayContaining(["replays.json", "since.json"]));
      expect(envelope).toMatchObject({ replays_sha256: sha256(await inputOf("replays.json")), since_sha256: sha256(await inputOf("since.json")) });
      expect(await inputOf("prompt.md")).toContain("time: no limit.");

      const passed = await repo.review(await checkArgs(repo, corrected, "two", closing()));
      expect([passed.code, passed.stdout.split("\n")[0]], said(passed)).toEqual([0, `VERDICT GO ${corrected}`]);
      const record = await keptJson(repo, (await journalLines(repo)).at(-1)?.["record"]);
      expect(record).toMatchObject({ envelope, sessions: [], replays: [], model: null, made_by: "hand" });
      expect(conform(reviewSchema(), "record", record)).toEqual({ value: record });
    });
  });

  it("REQ-070/S-1/AC-5 records nothing for an attempt that has its end, and goes on with the next attempt", async () => {
    await withPull(async (repo) => {
      const { head, kept, review } = repo;
      await repo.answered(await prepareArgs(repo, head, "one"));
      const end = { format: 1, at: "2026-12-25T10:00:00.000Z", kind: "attempt-end", round: 1, attempt: 1, state: "unfinished", cost_usd: 0.5, model: "claude-opus-5-5" };
      const text = chained([...(await journalLines(repo)), end]);
      await writeFile(join(kept, "journal.jsonl"), text);

      const refused = await review(await checkArgs(repo, head, "one", refusal()));
      expect(said(refused)).toMatch(/\bREVIEW_ATTEMPT\b/);
      expect(refused.stdout).not.toContain("VERDICT");
      expect([refused.code, await readFile(join(kept, "journal.jsonl"), "utf8")]).toEqual([2, text]);

      expect(await repo.answered(await prepareArgs(repo, head, "two"))).toMatchObject({ round: 1, attempt: 2 });
      const recorded = await review(await checkArgs(repo, head, "two", refusal()));
      expect([recorded.code, recorded.stdout.split("\n")[0]], said(recorded)).toEqual([1, `VERDICT NO-GO ${head}`]);

      // The next round names the record by the print that the journal keeps.
      const print = ((await journalLines(repo)).at(-1)?.["record"] as Json)["sha256"];
      const corrected = await correct(repo);
      await answer(repo, corrected);
      await repo.answered(await prepareArgs(repo, corrected, "three"));
      const envelope = JSON.parse(await readFile(join(outOf(repo, "three"), "envelope.json"), "utf8")) as Json;
      expect(envelope["previous"]).toEqual({ head, record_sha256: print });
    });
  });

  it("REQ-070/S-1/AC-5 refuses a trial with a review text whose schema has not the new keys", async () => {
    await withPull(async (repo) => {
      const { head, path, review } = repo;
      const older = await onMain(repo, { [SCHEMA_PATH]: olderSchema() });
      const main = await onMain(repo, { [SCHEMA_PATH]: schemaText() });
      await writeFile(path("given/description.txt"), "Two documents.");
      const trial = (text: string): string[] => [
        ...["prepare", "--trial", "--main", main, "--head", head, "--title", TITLE, "--description", path("given/description.txt")],
        ...["--facts", path("given/facts.json"), "--text", text, "--out", path("prepared/input")],
      ];
      const refused = await review(trial(older));
      expect(said(refused)).toMatch(/\bREVIEW_SCHEMA\b/);
      expect([refused.code === 0, await under(path("prepared"))]).toEqual([false, []]);

      const prepared = await review(trial(main));
      expect(prepared.code, said(prepared)).toBe(0);
    });
  });

  it("REQ-070/S-1/AC-5 writes the settings of a run in the envelope, and its minutes in the prompt", async () => {
    await withPull(async (repo) => {
      const main = await onMain(repo, { [TEXT_FILE]: TEXT });
      const settings = { model: "claude-opus-5-5", effort: "high", mode: "one", limit_minutes: 45 };
      const facts = await readFile(repo.path("given/facts.json"), "utf8");
      const input: object = { root: repo.root, pr: null, trial: true, main, head: repo.head, text: null, title: TITLE, description: "Two documents.", facts, round: 1, attempt: 1, previous: [], answers: null, settings };
      const built = await buildReview(input as Parameters<typeof buildReview>[0]);
      expect(built).not.toHaveProperty("problems");
      if ("problems" in built) return;
      expect(built.envelope).toMatchObject({ ...settings, replays_sha256: null, since_sha256: null });
      expect(conform(reviewSchema(), "envelope", built.envelope)).toEqual({ value: built.envelope });
      expect(Buffer.from(built.files.get("prompt.md") ?? []).toString("utf8")).toContain("time: 45.");
    });
  });
});
