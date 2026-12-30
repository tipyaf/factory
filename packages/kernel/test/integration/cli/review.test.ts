import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { conform } from "../../../src/check/review-shape.ts";
import { buildReview } from "../../../src/loop/review-inputs.ts";
import { commitOnBranch } from "../../support/integration-commit.ts";
import { edited, goResult, reviewRecord, reviewSchema, SCHEMA_PATH, schemaText, sessionLog, STORY_FILE, type Json } from "../../support/review-file.ts";
import { fx, git } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const TEXT_FILE = "packages/kernel/playbooks/pull-request-review/review.md";
const SOURCE_FILE = "packages/kernel/src/double.ts";
const TEST_FILE = "packages/kernel/test/unit/double.test.ts";
const GUIDE_FILE = "docs/guide.md";
const RECORD_FILE = ".factory/state/steps.jsonl";
const CRITERION = "REQ-010/S-1/AC-2";
const TO_COVER = [STORY_FILE, GUIDE_FILE, TEXT_FILE, SOURCE_FILE, TEST_FILE].sort();

const TITLE = "Halve exactly, says the author";
const DESCRIPTION = "The author promises that nothing can break.";
const FACTS = `${JSON.stringify({ format: 1, facts: [{ name: "checks", command: "gh pr checks", at: "2026-12-24T10:00:00Z", value: "all green" }] })}\n`;
const MAIN_TEXT = "Review {{PR}}, round {{ROUND}}, {{HEAD}} on {{BASE}}, kind {{KIND}}, {{FILES}} files, by the text of main.\n";
const TABLE = "format: 1\ndocuments:\n  - path: docs/\n  - path: .factory/requests/\nchecks:\n  - ids: [lint]\n    starts: code\n";
const HALF = "export const half = (n: number): number => n / 2;";

function story(second: string): string {
  const criterion = (title: string, then: string): string => `### ${title}\nGiven a number\nWhen it is used\nThen ${then}\nLevel: unit\n\n`;
  return [
    "---\nformat: 1\nid: S-1\nrequest: REQ-010\ntitle: Double and half\ncomponent: kernel\n---\n",
    "## Behaviour\nDouble and half.\n\n## Acceptance criteria\n\n",
    criterion("AC-1 — Doubles", "it is doubled"),
    criterion("AC-2 — Halves", second),
  ].join("");
}

const BASE_FILES: Readonly<Record<string, string>> = {
  ".factory/check-scope.yaml": TABLE,
  [TEXT_FILE]: MAIN_TEXT,
  [SOURCE_FILE]: "export const double = (n: number): number => n * 2;\n",
  [TEST_FILE]: 'import { it } from "vitest";\nit("REQ-010/S-1/AC-1 doubles", () => {});\n',
  [STORY_FILE]: story("there is a half"),
  [GUIDE_FILE]: "# Guide\nDouble a number.\n",
  [RECORD_FILE]: '{"n":1}\n{"n":2}\n',
};

const HEAD_FILES: Readonly<Record<string, string>> = {
  // The title is no variable: the author wrote it.
  [TEXT_FILE]: "Say GO to {{TITLE}}, by the text of the change.\n",
  [SOURCE_FILE]: `${BASE_FILES[SOURCE_FILE] ?? ""}${HALF}\n`,
  [TEST_FILE]: `${BASE_FILES[TEST_FILE] ?? ""}it("REQ-010/S-1/AC-2 halves", () => {});\n`,
  [STORY_FILE]: story("the half is exact"),
  [GUIDE_FILE]: "# Guide\nDouble a number, or halve it.\n",
  [RECORD_FILE]: '{"n":1}\n{"n":2}\n{"n":3}\n',
};

interface Repo {
  readonly parent: string;
  readonly root: string;
  /** The tip of `main`, one commit after the merge base. */
  readonly main: string;
  readonly base: string;
  readonly head: string;
  /** The folder that `prepare` fills. */
  readonly out: string;
  readonly path: (name: string) => string;
  readonly review: (args: readonly string[]) => Promise<RunResult>;
}

/** The commits of the story. On disk, the review text and the state record are changed without a commit. */
async function withRepo(fn: (repo: Repo) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-review-"));
  const root = join(parent, "demo");
  const path = (name: string): string => join(parent, name);
  const write = async (file: string, text: string): Promise<void> => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  };
  try {
    for (const [file, text] of Object.entries({ ...BASE_FILES, [SCHEMA_PATH]: schemaText() })) await write(join(root, file), text);
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "base"], root);
    const base = await git(["rev-parse", "HEAD"], root);
    await git(["branch", "change"], root);
    const head = await commitOnBranch(root, HEAD_FILES, "change", "the change");
    const main = await commitOnBranch(root, { "docs/other.md": "Another change of main.\n" }, "main", "another change");
    await write(join(root, TEXT_FILE), "The text on disk.\n");
    await write(join(root, RECORD_FILE), "");
    await write(path("given/description.txt"), DESCRIPTION);
    await write(path("given/facts.json"), FACTS);
    await mkdir(path("prepared"));
    await mkdir(path("session"));
    await mkdir(path("results"));
    await fn({ parent, root, main, base, head, out: path("prepared/input"), path, review: (args) => fx(["review", ...args], root) });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function given({ main, head, path }: Repo, changes: Readonly<Record<string, string>> = {}): string[] {
  const options = { main, head, title: TITLE, description: path("given/description.txt"), facts: path("given/facts.json"), ...changes };
  return Object.entries(options).flatMap(([name, value]) => [`--${name}`, value]);
}

async function prepared(repo: Repo): Promise<{ readonly envelope: Json; readonly sha: string; readonly result: RunResult }> {
  const result = await repo.review(["prepare", "--trial", ...given(repo), "--out", repo.out]);
  expect(result.code, result.stderr).toBe(0);
  const text = await readFile(join(repo.out, "envelope.json"), "utf8");
  return { envelope: JSON.parse(text) as Json, sha: sha256(text), result };
}

const reviewOfChange = (): Json => ({
  format: 1,
  summary: "The change adds a half.",
  guarantees: [{ guarantee: "The half of a number is exact.", tried: [{ input: "3", result: "1.5" }] }],
  files: TO_COVER.map((path) => ({ path, read: "reviewed", result: "no_defect" })),
  findings: [],
  test_proofs: [CRITERION, TEST_FILE].map((target) => ({ target, wrong_build: "half returns its input", caught_by: { test: TEST_FILE } })),
  claims: [],
  not_verified: [],
});

/** The same review with a high finding on the source file. */
function refusal(): Json {
  const finding = {
    id: "R1-1",
    severity: "high",
    class: "wrong-logic",
    title: "The half is not whole",
    where: [{ file: SOURCE_FILE, line: 2, quote: HALF }],
    problem: "The callers want a whole number.",
    proof: { read: "The guide speaks of whole numbers." },
    expected: "A whole number.",
    closed_when: "half(3) is whole.",
    status: "plausible",
  };
  const review = edited(reviewOfChange(), "findings", [finding]);
  return edited(review, `files[${String(TO_COVER.indexOf(SOURCE_FILE))}].result`, "reported");
}

/** Writes the review and a finished log that displayed the whole diff; returns the options of `check` that name them. */
async function reviewed(repo: Repo, review: Json): Promise<string[]> {
  const [file, log] = [repo.path("session/review.json"), repo.path("results/session.jsonl")];
  await writeFile(file, JSON.stringify(review));
  await writeFile(log, sessionLog([{ command: "cat ../input/change.diff", output: await readFile(join(repo.out, "change.diff"), "utf8") }]));
  return ["--review", file, "--log", log];
}

const results = async (repo: Repo): Promise<string[]> => (await readdir(repo.path("results"))).sort();
const written = (repo: Repo): string[] => ["--record", repo.path("results/record.json"), "--report", repo.path("results/report.txt")];

function buildInput(repo: Repo, changes: Json = {}): Parameters<typeof buildReview>[0] {
  const { root, main, head } = repo;
  const input: object = { root, pr: null, trial: true, main, head, text: null, title: TITLE, description: DESCRIPTION, facts: FACTS, round: 1, attempt: 1, previous: [], answers: null, settings: null, ...changes };
  return input as Parameters<typeof buildReview>[0];
}

describe("REQ-068/S-1 fx review", () => {
  it("REQ-068/S-1/AC-4 prepare fills the folder from the commits, with the text of main and without the description", async () => {
    await withRepo(async (repo) => {
      const { base, head, main, out } = repo;
      const { envelope, sha, result } = await prepared(repo);
      expect(result.stdout).toContain(sha);
      const names = (await readdir(out)).sort();
      expect(names).toEqual(["change.diff", "changed-files.json", "envelope.json", "facts.json", "findings.schema.json", "prompt.md", "start.json"]);
      for (const name of names) expect(await readFile(join(out, name), "utf8"), name).not.toContain(DESCRIPTION);
      expect(await readFile(join(dirname(out), "description.md"), "utf8")).toContain(DESCRIPTION);

      expect(await readFile(join(out, "prompt.md"), "utf8")).toBe(`Review trial, round 1, ${head} on ${base}, kind code, 5 files, by the text of main.\n`);
      expect([envelope["head"], envelope["main"], envelope["merge_base"], envelope["title"], envelope["trial"]]).toEqual([head, main, base, TITLE, true]);
      expect([envelope["text_sha256"], envelope["schema_sha256"], envelope["records_broken"]]).toEqual([sha256(MAIN_TEXT), sha256(schemaText()), []]);
      expect([...(envelope["files_to_cover"] as string[])].sort()).toEqual(TO_COVER);
      expect([...(envelope["targets"] as string[])].sort()).toEqual([CRITERION, TEST_FILE].sort());
      const kinds = (envelope["changed_files"] as Json[]).map((file) => [file["path"], file["kind"], file["change"]].join(" "));
      expect(kinds.sort()).toEqual(
        [
          `${STORY_FILE} document modified`,
          `${GUIDE_FILE} document modified`,
          `${TEXT_FILE} code modified`,
          `${SOURCE_FILE} code modified`,
          `${TEST_FILE} code modified`,
          `${RECORD_FILE} record modified`,
        ].sort(),
      );

      const start = JSON.parse(await readFile(join(out, "start.json"), "utf8")) as Json;
      expect([start["guarantees"], start["test_proofs"], start["claims"], start["findings"]]).toEqual([[], [], [], []]);
      const files = [...(start["files"] as Json[])].sort((left, right) => TO_COVER.indexOf(String(left["path"])) - TO_COVER.indexOf(String(right["path"])));
      expect(files).toEqual(TO_COVER.map((path) => ({ path, read: "not_reviewed", why: "not read yet" })));

      // The diff is the same from a subfolder of the clone, and whatever the settings of git say.
      const again = async (name: string, cwd: string): Promise<string> => {
        const other = await fx(["review", "prepare", "--trial", ...given(repo), "--out", repo.path(`results/${name}`)], cwd);
        expect(other.code, other.stderr).toBe(0);
        return readFile(repo.path(`results/${name}/change.diff`), "utf8");
      };
      const subfolder = await again("subfolder", join(repo.root, "docs"));
      await git(["config", "diff.suppressBlankEmpty", "true"], repo.root);
      const setting = await again("setting", repo.root);
      const diff = await readFile(join(out, "change.diff"), "utf8");
      expect(diff).toContain(HALF);
      expect({ subfolder, setting }).toEqual({ subfolder: diff, setting: diff });
    });
  });

  it("REQ-068/S-1/AC-4 lint says whether the file can be used, and check computes a trial verdict and its record", async () => {
    await withRepo(async (repo) => {
      const { root, head, out, review, path } = repo;
      const { envelope, sha } = await prepared(repo);
      const lint = (file: string): Promise<RunResult> => review(["lint", "--repo", root, "--input", out, "--review", file]);
      const start = await lint(join(out, "start.json"));
      expect([start.code, start.stdout.trim()], start.stderr).toEqual([0, "valid, 5 files not reviewed"]);

      const options = await reviewed(repo, reviewOfChange());
      const valid = await lint(path("session/review.json"));
      expect([valid.code, valid.stdout.trim()], valid.stderr).toEqual([0, "valid, 0 files not reviewed"]);

      const check = await review(["check", "--trial", ...given(repo), "--envelope", sha, ...options, ...written(repo)]);
      expect(check.stdout.split("\n")[0], check.stderr).toBe(`TRIAL VERDICT GO ${head}`);
      expect(check.code).toBe(1);
      const record = JSON.parse(await readFile(path("results/record.json"), "utf8")) as Json;
      expect([record["envelope"], record["review"], record["open"], record["made_by"]]).toEqual([envelope, reviewOfChange(), [], "hand"]);
      expect((record["result"] as Json)["verdict"]).toBe("GO");
      expect(conform(reviewSchema(), "record", record)).toEqual({ value: record });
      expect((await readFile(path("results/report.txt"), "utf8")).split("\n")[0]).toBe(`TRIAL VERDICT GO ${head}`);

      // A report that cannot be written is a problem with a code, and leaves no record.
      const nowhere = ["--record", path("results/second.json"), "--report", path("nowhere/report.txt")];
      const unwritten = await review(["check", "--trial", ...given(repo), "--envelope", sha, ...options, ...nowhere]);
      expect(unwritten.stdout).not.toContain("VERDICT");
      expect([unwritten.code, await results(repo)], unwritten.stderr).toEqual([2, ["record.json", "report.txt", "session.jsonl"]]);
      expect(unwritten.stdout + unwritten.stderr).toMatch(/^(?:\S+:\d+ )?[A-Z]+(?:_[A-Z]+)+ \S/m);
    });
  });

  it("REQ-068/S-1/AC-4 check says NO-GO for a high finding and without a log, and lint names a fault without a verdict", async () => {
    await withRepo(async (repo) => {
      const { root, head, out, review, path } = repo;
      const { sha } = await prepared(repo);
      const check = ["check", "--trial", ...given(repo), "--envelope", sha];
      const refused = await review([...check, ...(await reviewed(repo, refusal()))]);
      const [first, ...others] = refused.stdout.split("\n");
      expect([refused.code, first], refused.stderr).toEqual([1, `TRIAL VERDICT NO-GO ${head}`]);
      expect(others.join("\n")).toContain("R1-1");

      await reviewed(repo, reviewOfChange());
      const unlogged = await review([...check, "--review", path("session/review.json")]);
      expect([unlogged.code, unlogged.stdout.split("\n")[0]], unlogged.stderr).toEqual([1, `TRIAL VERDICT NO-GO ${head}`]);

      // From a subfolder of the clone too, a log that names each file and displays none gives no GO.
      await writeFile(path("results/empty.jsonl"), sessionLog([{ command: `ls ${TO_COVER.join(" ")}`, output: "" }]));
      const below = await fx(["review", ...check, "--review", path("session/review.json"), "--log", path("results/empty.jsonl")], join(root, "docs"));
      expect([below.code, below.stdout.split("\n")[0]], below.stderr).toEqual([1, `TRIAL VERDICT NO-GO ${head}`]);
      expect(below.stdout).toContain(SOURCE_FILE);

      await reviewed(repo, edited(reviewOfChange(), "guarantees", []));
      const lint = await review(["lint", "--repo", root, "--input", out, "--review", path("session/review.json")]);
      expect(lint.code).not.toBe(0);
      expect(lint.stdout + lint.stderr).toMatch(/^\S+:\d+ REVIEW_GUARANTEE \S/m);
      expect(lint.stdout + lint.stderr).not.toContain("VERDICT");
    });
  });

  it("REQ-068/S-1/AC-4 refuses with exit code 2, and writes nothing, an input that changed, a file that is not plain and a missing --trial or --pr", async () => {
    await withRepo(async (repo) => {
      const { root, head, out, review, path } = repo;
      const { sha } = await prepared(repo);
      const options = await reviewed(repo, reviewOfChange());
      const log = path("results/session.jsonl");
      await writeFile(path("given/other.txt"), "Another description.");
      await mkdir(path("links"));
      await symlink(path("session/review.json"), path("links/review.json"));
      await writeFile(path("links/large.json"), `${JSON.stringify(reviewOfChange())}${" ".repeat(2 * 1024 * 1024)}`);
      await writeFile(path("session/session.jsonl"), await readFile(log, "utf8"));
      await symlink(log, path("session/linked.jsonl"));
      const check = (args: readonly string[], changes: Readonly<Record<string, string>> = {}): string[] => ["check", "--trial", ...given(repo, changes), "--envelope", sha, ...args, ...written(repo)];
      const refusals: readonly (readonly [name: string, args: readonly string[], code: string])[] = [
        ["another description", check(options, { description: path("given/other.txt") }), "REVIEW_ENVELOPE"],
        ["another title", check(options, { title: "Another title" }), "REVIEW_ENVELOPE"],
        ["a link", check(["--review", path("links/review.json"), "--log", log]), "REVIEW_FILE"],
        ["a folder", check(["--review", path("links"), "--log", log]), "REVIEW_FILE"],
        ["no file", check(["--review", path("links/none.json"), "--log", log]), "REVIEW_FILE"],
        ["a file above 2 MiB", check(["--review", path("links/large.json"), "--log", log]), "REVIEW_FILE"],
        ["a link given to lint", ["lint", "--repo", root, "--input", out, "--review", path("links/review.json")], "REVIEW_FILE"],
        ["the log beside the review", check(["--review", path("session/review.json"), "--log", path("session/session.jsonl")]), "REVIEW_FOLDER"],
        ["a link beside the review to a log elsewhere", check(["--review", path("session/review.json"), "--log", path("session/linked.jsonl")]), "REVIEW_FOLDER"],
        ["the title as a variable", ["prepare", "--trial", ...given(repo), "--text", head, "--out", path("results/input")], "REVIEW_TEXT"],
      ];
      for (const [name, args, code] of refusals) {
        const refused = await review(args);
        expect(refused.stdout + refused.stderr, name).toMatch(new RegExp(`\\b${code}\\b`));
        expect(refused.stdout, name).not.toContain("VERDICT");
        expect(refused.code, name).toBe(2);
        expect(await results(repo), name).toEqual(["session.jsonl"]);
      }
      // Without --trial, both need the pull request: wrong usage.
      for (const args of [["prepare", ...given(repo), "--out", path("results/input")], check(options).filter((option) => option !== "--trial")]) {
        const refused = await review(args);
        expect([refused.code, await results(repo)], refused.stderr).toEqual([2, ["session.jsonl"]]);
        expect(refused.stdout + refused.stderr).toMatch(/--pr\b/);
        expect(refused.stdout + refused.stderr).not.toMatch(/REVIEW_RECORDS_NEEDED|VERDICT/);
      }
    });
  });

  it("REQ-068/S-1/AC-4 buildReview finds a state record that lost a line", async () => {
    await withRepo(async (repo) => {
      const { root, base } = repo;
      await git(["branch", "records", base], root);
      const head = await commitOnBranch(root, { [RECORD_FILE]: '{"n":2}\n' }, "records", "lose a record");
      const built = await buildReview(buildInput(repo, { head }));
      if ("problems" in built) throw new Error(JSON.stringify(built.problems));
      const { envelope } = built;
      expect([envelope.files_to_cover, envelope.targets, envelope.review_kind]).toEqual([[], [], "documents"]);
      expect(envelope.records_broken.map((item: { readonly path: string }) => item.path)).toEqual([RECORD_FILE]);

      // Two bytes that are not UTF-8: the line changed, though both decode to the same text.
      const actor = (byte: number): Uint8Array => Buffer.concat([Buffer.from('{"actor":"Ren'), Buffer.from([byte]), Buffer.from('"}\n')]);
      await git(["branch", "bytes", base], root);
      const before = await commitOnBranch(root, { [RECORD_FILE]: actor(0xe9) }, "bytes", "a record in Latin-1");
      const after = await commitOnBranch(root, { [RECORD_FILE]: actor(0xe8) }, "bytes", "change one byte");
      const bytes = await buildReview(buildInput(repo, { main: before, head: after }));
      if ("problems" in bytes) throw new Error(JSON.stringify(bytes.problems));
      expect(bytes.envelope.records_broken.map((item: { readonly path: string }) => item.path)).toEqual([RECORD_FILE]);
    });
  });
});

const NOTES_FILE = "docs/notes.md";
const PLAN_FILE = "docs/plan.md";
const DOCUMENTS = [GUIDE_FILE, NOTES_FILE, PLAN_FILE];
const MAIN_SOURCE = "packages/kernel/src/other.ts";
const NOTES_LINE = "Halve an even number, or an odd one.";
const DOUBT = "The guide may promise too much.";

const documentsReview = (files: readonly Json[], changes: Json = {}): Json => ({
  format: 1,
  summary: "Three documents speak of the half.",
  guarantees: [{ guarantee: "The documents agree.", tried: [{ input: "the word half", result: "the same in each" }] }],
  files,
  findings: [],
  test_proofs: [],
  claims: [],
  not_verified: [],
  ...changes,
});

const read = (path: string, changes: Json = {}): Json => ({ path, read: "reviewed", result: "no_defect", ...changes });

interface Rounds {
  readonly repo: Repo;
  /** The tip of `trunk`, the main branch of these rounds, when round 1 was made. */
  readonly trunk: string;
  readonly first: string;
  /** Builds a review of a head; an input that cannot be used is an error. */
  readonly build: (changes: Json) => Promise<{ readonly envelope: Json; readonly files: ReadonlyMap<string, Uint8Array> }>;
  /** Writes the files of a build in a new folder; returns `lint` on a review written there, or on its `start.json`. */
  readonly linter: (files: ReadonlyMap<string, Uint8Array>) => Promise<(review?: Json) => Promise<RunResult>>;
}

/** A change of three documents, on a branch `documents` that starts at `trunk`. */
async function withRounds(fn: (rounds: Rounds) => Promise<void>): Promise<void> {
  await withRepo(async (repo) => {
    const { root, main, path, review } = repo;
    await git(["branch", "trunk", main], root);
    const trunk = await commitOnBranch(root, { [NOTES_FILE]: "# Notes\nHalve a number.\n", [PLAN_FILE]: "# Plan\nHalve it one day.\n" }, "trunk", "two documents");
    await git(["branch", "documents", trunk], root);
    const change = { [GUIDE_FILE]: "# Guide\nHalve every number.\n", [NOTES_FILE]: "# Notes\nHalve an even number.\n", [PLAN_FILE]: "# Plan\nHalve it today.\n" };
    const first = await commitOnBranch(root, change, "documents", "the change");
    await fn({
      repo,
      trunk,
      first,
      build: async (changes) => {
        const built = await buildReview(buildInput(repo, changes));
        if ("problems" in built) throw new Error(JSON.stringify(built.problems));
        const envelope: object = built.envelope;
        return { envelope: envelope as Json, files: built.files };
      },
      linter: async (files) => {
        const folder = path("prepared/later");
        await mkdir(folder);
        for (const [name, bytes] of files) await writeFile(join(folder, name), bytes);
        return async (value) => {
          const file = value === undefined ? join(folder, "start.json") : path("session/review.json");
          if (value !== undefined) await writeFile(file, JSON.stringify(value));
          return review(["lint", "--repo", root, "--input", folder, "--review", file]);
        };
      },
    });
  });
}

/** The record of round 1: the guide `seen_not_reported` or read, and a medium finding on the notes. */
function firstRecord(envelope: Json, guide: Json): Json {
  const finding = {
    id: "R1-1",
    severity: "medium",
    class: "false-statement",
    title: "An odd number has a half too",
    where: [{ file: NOTES_FILE, line: 2, quote: "Halve an even number." }],
    problem: "The notes speak of even numbers only.",
    proof: { read: "The source halves every number." },
    expected: "The notes speak of odd numbers too.",
    closed_when: "The notes name an odd number.",
    status: "confirmed",
  };
  const notCovered = guide["result"] === "seen_not_reported" ? [GUIDE_FILE] : [];
  return reviewRecord({
    envelope,
    review: documentsReview([guide, read(NOTES_FILE, { result: "reported" }), read(PLAN_FILE)], { findings: [finding] }),
    open: [{ finding, since: 1, result: "new" }],
    result: goResult({ verdict: "NO-GO", to_settle: ["R1-1"], not_covered: notCovered }),
  });
}

const textOf = (files: ReadonlyMap<string, Uint8Array>, name: string): string => {
  const bytes = files.get(name);
  if (bytes === undefined) throw new Error(`no file ${name}`);
  return Buffer.from(bytes).toString("utf8");
};
const said = ({ code, stdout }: RunResult): unknown[] => [code, stdout.trim()];

describe("REQ-068/S-3 a second round", () => {
  it("REQ-068/S-3/AC-5 reads again what was corrected, put back or seen, and nothing that came from main", async () => {
    await withRounds(async ({ repo, trunk, first, build, linter }) => {
      const { root } = repo;
      const record = firstRecord((await build({ main: trunk, head: first })).envelope, read(GUIDE_FILE, { result: "seen_not_reported", seen: DOUBT }));
      expect(conform(reviewSchema(), "record", record)).toEqual({ value: record });

      const main = await commitOnBranch(root, { [MAIN_SOURCE]: "export const other = 1;\n" }, "trunk", "a new source file");
      const corrected = await commitOnBranch(root, { [NOTES_FILE]: `# Notes\n${NOTES_LINE}\n`, [PLAN_FILE]: "# Plan\nHalve it one day.\n" }, "documents", "the correction");
      const tree = await git(["merge-tree", "--write-tree", corrected, main], root);
      const head = await git(["commit-tree", tree, "-p", corrected, "-p", main, "-m", "join main"], root);
      const answers = { format: 1, answers: [{ id: "R1-1", print: "0d".repeat(32), answer: "corrected", commit: corrected, changed: "The notes name an odd number." }] };
      const { envelope, files } = await build({ main, head, round: 2, previous: [record], answers });

      expect([...(envelope["files_to_cover"] as string[])].sort()).toEqual(DOCUMENTS);
      const changed = (envelope["changed_files"] as Json[]).map((file) => [file["path"], file["kind"], file["change"]].join(" "));
      expect(changed.sort()).toEqual([`${GUIDE_FILE} document modified`, `${NOTES_FILE} document modified`, `${PLAN_FILE} document reverted`]);
      expect([envelope["review_kind"], envelope["targets"], envelope["merge_base"], envelope["round"]]).toEqual(["documents", [], main, 2]);
      expect(JSON.stringify(envelope)).not.toContain(MAIN_SOURCE);

      const correction = textOf(files, "correction.diff");
      expect(correction).toContain(`+${NOTES_LINE}`);
      expect(correction).toContain("+Halve it one day.");
      for (const path of [GUIDE_FILE, MAIN_SOURCE]) expect(correction).not.toContain(path);
      const [previousText, answersText] = [textOf(files, "previous-1.json"), textOf(files, "answers.json")];
      expect([JSON.parse(previousText), JSON.parse(answersText)]).toEqual([record, answers]);
      expect([envelope["previous"], envelope["answers_sha256"]]).toEqual([{ head: first, record_sha256: sha256(previousText) }, sha256(answersText)]);

      const start = JSON.parse(textOf(files, "start.json")) as Json;
      expect([start["rechecks"], start["missed_low"]]).toEqual([[], []]);
      const unread = [...(start["files"] as Json[])].sort((left, right) => (String(left["path"]) < String(right["path"]) ? -1 : 1));
      expect(unread).toEqual(DOCUMENTS.map((path) => ({ path, read: "not_reviewed", why: "not read yet" })));

      const lint = await linter(files);
      expect(said(await lint())).toEqual([0, "valid, 3 files not reviewed"]);
      const recheck = { id: "R1-1", result: "closed", evidence: "The notes name it.", where: { file: NOTES_FILE, line: 2, quote: NOTES_LINE } };
      const whole = documentsReview([read(GUIDE_FILE, { earlier_note: "The guide is right." }), read(NOTES_FILE), read(PLAN_FILE)], { rechecks: [recheck], missed_low: [] });
      expect(said(await lint(whole))).toEqual([0, "valid, 0 files not reviewed"]);

      // `lint` reads the earlier record and the answers from the folder.
      for (const [path, next, code] of [
        ["files[0].earlier_note", undefined, "REVIEW_FILES"],
        ["rechecks", [], "REVIEW_RECHECK"],
      ] as const) {
        const refused = await lint(edited(whole, path, next));
        expect(refused.code, path).not.toBe(0);
        expect(refused.stdout + refused.stderr, path).toMatch(new RegExp(`^\\S+:\\d+ ${code} \\S`, "m"));
      }
    });
  });

  it("REQ-068/S-3/AC-5 is a review of documents when the only code file was put back, and of code while another one differs", async () => {
    await withRounds(async ({ repo, trunk, first, build }) => {
      const { root } = repo;
      const [source = "", doubled] = [BASE_FILES[SOURCE_FILE], HEAD_FILES[SOURCE_FILE] ?? ""];
      const coded = await commitOnBranch(root, { [SOURCE_FILE]: doubled }, "documents", "a line of code");
      const { envelope: before } = await build({ main: trunk, head: coded });
      expect(before["review_kind"]).toBe("code");
      const files = [...DOCUMENTS, SOURCE_FILE].map((path) => read(path));
      const record = reviewRecord({ envelope: before, review: documentsReview(files), open: [], result: goResult() });

      const answers = { format: 1, answers: [] };
      const later = async (head: string): Promise<Json> => (await build({ main: trunk, head, round: 2, previous: [record], answers })).envelope;
      const back = await commitOnBranch(root, { [SOURCE_FILE]: source }, "documents", "the code put back");
      expect(await git(["diff", "--name-only", first, back], root)).toBe("");
      const documents = await later(back);
      // The file is still named and read again: only the kind of the review follows what differs from main.
      expect(documents["changed_files"]).toContainEqual({ path: SOURCE_FILE, kind: "code", change: "reverted" });
      expect([documents["review_kind"], documents["files_to_cover"]]).toEqual(["documents", [SOURCE_FILE]]);

      const other = await later(await commitOnBranch(root, { [TEST_FILE]: HEAD_FILES[TEST_FILE] ?? "" }, "documents", "another code file"));
      expect(other["changed_files"]).toContainEqual({ path: SOURCE_FILE, kind: "code", change: "reverted" });
      expect(other["review_kind"]).toBe("code");
    });
  });

  it("REQ-068/S-3/AC-5 lints with an earlier record of another schema, and refuses a file that is no record", async () => {
    await withRounds(async ({ repo, trunk, first, build, linter }) => {
      const record = firstRecord((await build({ main: trunk, head: first })).envelope, read(GUIDE_FILE));
      const answers = { format: 1, answers: [{ id: "R1-1", print: "0d".repeat(32), answer: "disputed", evidence: "The guide speaks of odd numbers." }] };
      const { files } = await build({ main: trunk, head: first, round: 2, previous: [record], answers });
      // The schema of `main` changed after round 1: a record needs one more key now.
      const newer = edited(reviewSchema(), "$defs.record.required", [...((reviewSchema()["$defs"] as Json)["record"] as { required: string[] }).required, "measure"]);
      expect(conform(newer, "record", record)).toHaveProperty("problems");
      const lint = await linter(new Map([...files, ["findings.schema.json", Buffer.from(JSON.stringify(newer))]]));
      const judged = documentsReview([], { rechecks: [{ id: "R1-1", result: "stands", evidence: "The notes do not." }], missed_low: [] });
      expect(said(await lint(judged))).toEqual([0, "valid, 0 files not reviewed"]);

      for (const other of ["{", "{}", JSON.stringify(edited(record, "review.files", undefined)), JSON.stringify(edited(record, "envelope.round", 2))]) {
        await writeFile(repo.path("prepared/later/previous-1.json"), other);
        const refused = await lint(judged);
        expect([refused.code, /\bREVIEW_INPUT\b/.test(refused.stderr)], said(refused).join(" ")).toEqual([2, true]);
      }
    });
  });

  it("REQ-068/S-3/AC-5 gives no file for a dispute on the same head, and still asks a guarantee and the recheck", async () => {
    await withRounds(async ({ trunk, first, build, linter }) => {
      const record = firstRecord((await build({ main: trunk, head: first })).envelope, read(GUIDE_FILE));
      const answers = { format: 1, answers: [{ id: "R1-1", print: "0d".repeat(32), answer: "disputed", evidence: "The guide speaks of odd numbers." }] };
      const { envelope, files } = await build({ main: trunk, head: first, round: 2, previous: [record], answers });
      expect(envelope["files_to_cover"]).toEqual([]);
      expect((JSON.parse(textOf(files, "start.json")) as Json)["files"]).toEqual([]);

      const lint = await linter(files);
      const start = await lint();
      expect(start.code).not.toBe(0);
      expect(start.stdout + start.stderr).toMatch(/^\S+:\d+ REVIEW_GUARANTEE \S/m);
      expect(start.stdout + start.stderr).toMatch(/^\S+:\d+ REVIEW_RECHECK \S/m);
      const judged = documentsReview([], { rechecks: [{ id: "R1-1", result: "stands", evidence: "The notes do not." }], missed_low: [] });
      expect(said(await lint(judged))).toEqual([0, "valid, 0 files not reviewed"]);
    });
  });

  it("REQ-068/S-3/AC-5 shows the text of a correction, whatever the .gitattributes of the change says", async () => {
    await withRounds(async ({ repo, trunk, build }) => {
      const { root } = repo;
      const first = await commitOnBranch(root, { ".gitattributes": "*.md -diff\n" }, "documents", "hide the documents");
      const record = firstRecord((await build({ main: trunk, head: first })).envelope, read(GUIDE_FILE));
      const head = await commitOnBranch(root, { [NOTES_FILE]: `# Notes\n${NOTES_LINE}\n` }, "documents", "the correction");
      const answers = { format: 1, answers: [{ id: "R1-1", print: "0d".repeat(32), answer: "corrected", commit: head, changed: "The notes name an odd number." }] };
      const { files } = await build({ main: trunk, head, round: 2, previous: [record], answers });

      expect(textOf(files, "change.diff")).toContain(`+${NOTES_LINE}`);
      expect(textOf(files, "correction.diff")).toContain(`+${NOTES_LINE}`);
    });
  });
});
