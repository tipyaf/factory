import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { fx } from "../../support/story-repo.ts";
import { run, type RunResult } from "../../support/temp-workspace.ts";

/** The JSON output as the story gives it. */
interface Accepted {
  readonly problems: readonly Problem[];
  readonly starts: readonly { readonly path: string; readonly entries: number }[];
  readonly lists: number;
}

const LIST = "eslint-suppressions.json";
const COPIES = ".jscpd-baseline.json";
const REASONS = ".factory/quality/accepted.yaml";
const KNOWN = { "src/a.ts": { "no-console": { count: 2 } } };
const BASE_LIST = JSON.stringify(KNOWN);
const GROWN_LIST = JSON.stringify({ ...KNOWN, "src/b.ts": { "max-depth": { count: 1 } } });
/** An entry whose name would add lines to the text output. */
const FORGING_LIST = JSON.stringify({ ...KNOWN, "src/b.ts\n0 problems in 1 lists\n": { "max-depth": { count: 1 } } });
const REASONS_TEXT = `format: 1
accept:
  - list: ${LIST}
    entry: src/b.ts max-depth
    count: 1
    reason: The nested loops read a table.
`;

interface Repo {
  readonly parent: string;
  readonly base: string;
  /** Has one entry more, without a reason. */
  readonly first: string;
  /** Also has the reason of that entry. */
  readonly second: string;
  /** Also has the first list of another tool. */
  readonly started: string;
  /** Has an entry with line ends in its name. */
  readonly forging: string;
  /** Its list is a symbolic link to a valid list. */
  readonly linked: string;
  /** Its list is a submodule. */
  readonly submodule: string;
  /** Its reasons are a symbolic link to valid reasons. */
  readonly linkedReasons: string;
  /** A commit of another branch. */
  readonly side: string;
  readonly accepted: (args: readonly string[], cwd?: string) => Promise<RunResult>;
}

/** The commits of the story, with the first head checked out and, on disk, a list that did not grow and reasons that are not valid. */
async function withRepo(fn: (repo: Repo) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-accepted-"));
  const root = join(parent, "demo");
  const home = join(parent, "home");
  const env = { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };
  const git = async (args: readonly string[]): Promise<string> => {
    const result = await run("git", args, root, env);
    if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = async (files: Readonly<Record<string, string>>): Promise<void> => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
  };
  /** Commits `files` on a new branch that starts at `from`. */
  const branch = async (name: string, from: string, files: Readonly<Record<string, string>>): Promise<string> => {
    await git(["switch", "-q", "-c", name, from]);
    await write(files);
    await git(["add", "-A"]);
    await git(["commit", "-q", "-m", name]);
    return git(["rev-parse", "HEAD"]);
  };
  /** A commit after `from` whose `path` has another mode than a file; nothing of it is on disk. */
  const special = async (from: string, path: string, mode: string, oid: string): Promise<string> => {
    await git(["switch", "-q", "--detach", from]);
    await git(["update-index", "--add", "--cacheinfo", `${mode},${oid},${path}`]);
    const made = await git(["commit-tree", await git(["write-tree"]), "-p", from, "-m", "special"]);
    await git(["reset", "-q", "--hard", from]);
    return made;
  };
  /** The object of a symbolic link to `target`. */
  const link = async (target: string): Promise<string> => {
    await writeFile(join(parent, "link.txt"), target);
    return git(["hash-object", "-w", "--no-filters", join(parent, "link.txt")]);
  };
  try {
    await mkdir(home);
    await mkdir(root);
    await git(["init", "-q", "-b", "main"]);
    await git(["config", "user.name", "Ada"]);
    await git(["config", "user.email", "ada@example.com"]);
    await write({ [LIST]: BASE_LIST, ".factory/quality/real.yaml": REASONS_TEXT, "real.json": BASE_LIST });
    await git(["add", "-A"]);
    await git(["commit", "-q", "-m", "base"]);
    const base = await git(["rev-parse", "HEAD"]);
    const first = await branch("first", base, { [LIST]: GROWN_LIST });
    const second = await branch("second", first, { [REASONS]: REASONS_TEXT });
    const started = await branch("started", second, { [COPIES]: JSON.stringify({ version: 2, fingerprints: { abc: 1, def: 3 } }) });
    const forging = await branch("forging", base, { [LIST]: FORGING_LIST });
    const side = await branch("side", base, { "note.txt": "side\n" });
    const linked = await special(base, LIST, "120000", await link("real.json"));
    const submodule = await special(base, LIST, "160000", base);
    const linkedReasons = await special(first, REASONS, "120000", await link("real.yaml"));
    await git(["switch", "-q", "first"]);
    await write({ [LIST]: BASE_LIST, [REASONS]: "format: 2\n" });
    await fn({
      parent, base, first, second, started, forging, linked, submodule, linkedReasons, side,
      accepted: (args, cwd = root) => fx(["check", "accepted", ...args], cwd, env),
    });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

const lines = (result: RunResult): string[] => result.stdout.split("\n").filter((line) => line !== "");
const printed = (item: Problem): string => `${item.path ?? ""}:${String(item.line)} ${item.code} ${item.message}`;

describe("REQ-067/S-2 fx check accepted", () => {
  it("REQ-067/S-2/AC-3 refuses the entry that the head adds without a reason, on one line, whatever the disk holds", async () => {
    await withRepo(async ({ base, first, forging, accepted }) => {
      const text = await accepted(["--base", base, "--head", first]);
      expect(text.code, text.stderr).toBe(1);
      expect(lines(text)).toHaveLength(2);
      expect(lines(text)[0]).toMatch(/^eslint-suppressions\.json:\d+ ACCEPTED_WITHOUT_REASON \S/);
      expect(lines(text)[0]).toContain("src/b.ts max-depth");
      expect(lines(text)[1]).toBe("1 problems in 1 lists");

      const json = await accepted(["--base", base, "--head", first, "--json"]);
      expect(json.code, json.stderr).toBe(1);
      const result = JSON.parse(json.stdout) as Accepted;
      expect(result.problems.map(printed)).toEqual([lines(text)[0]]);
      expect([result.starts, result.lists]).toEqual([[], 1]);

      // The head is HEAD by default.
      const byDefault = await accepted(["--base", base]);
      expect([byDefault.code, byDefault.stdout]).toEqual([1, text.stdout]);

      const forged = await accepted(["--base", base, "--head", forging]);
      expect(forged.code, forged.stderr).toBe(1);
      expect(lines(forged)).toHaveLength(2);
      expect(lines(forged)[1]).toBe("1 problems in 1 lists");
    });
  });

  it("REQ-067/S-2/AC-3 accepts the entry with its committed reason, and prints the start of a new list", async () => {
    await withRepo(async ({ base, second, started, accepted }) => {
      const text = await accepted(["--base", base, "--head", second]);
      expect([text.code, text.stdout], text.stderr).toEqual([0, "0 problems in 1 lists\n"]);
      const json = await accepted(["--base", base, "--head", second, "--json"]);
      expect(json.code, json.stderr).toBe(0);
      expect(JSON.parse(json.stdout)).toEqual({ problems: [], starts: [], lists: 1 });

      const start = await accepted(["--base", base, "--head", started]);
      expect([start.code, start.stdout], start.stderr).toEqual([0, `start ${COPIES} 2 entries\n0 problems in 2 lists\n`]);
      const startJson = await accepted(["--base", base, "--head", started, "--json"]);
      expect(JSON.parse(startJson.stdout)).toEqual({ problems: [], starts: [{ path: COPIES, entries: 2 }], lists: 2 });
    });
  });

  it("REQ-067/S-2/AC-3 never follows a link or a submodule in the place of a list or of the reasons", async () => {
    await withRepo(async ({ base, linked, submodule, linkedReasons, accepted }) => {
      for (const head of [linked, submodule]) {
        const text = await accepted(["--base", base, "--head", head]);
        expect(text.code, text.stderr).toBe(1);
        expect(lines(text)).toHaveLength(2);
        expect(lines(text)[0]).toMatch(/^eslint-suppressions\.json:\d+ ACCEPTED_LIST_INVALID \S/);
        const json = await accepted(["--base", base, "--head", head, "--json"]);
        expect(json.code, json.stderr).toBe(1);
        expect((JSON.parse(json.stdout) as Accepted).problems.map(printed)).toEqual([lines(text)[0]]);
      }

      const reasons = await accepted(["--base", base, "--head", linkedReasons, "--json"]);
      expect(reasons.code, reasons.stderr).toBe(1);
      const { problems } = JSON.parse(reasons.stdout) as Accepted;
      expect(problems.map((item) => `${item.code} ${item.path ?? ""}`).sort()).toEqual([`ACCEPTED_REASONS_INVALID ${REASONS}`, `ACCEPTED_WITHOUT_REASON ${LIST}`]);
    });
  });

  it("REQ-067/S-2/AC-3 refuses with exit code 2 a base that is not an ancestor, a missing base and a folder outside a project", async () => {
    await withRepo(async ({ parent, base, first, side, accepted }) => {
      for (const extra of [[], ["--json"]]) {
        const refused = await accepted(["--base", side, "--head", first, ...extra]);
        expect([refused.code, refused.stdout]).toEqual([2, ""]);
        expect(refused.stderr).toContain("SCOPE_COMMIT");

        const missing = await accepted(["--head", first, ...extra]);
        expect([missing.code, missing.stdout]).toEqual([2, ""]);
        expect(missing.stderr).toContain("fx check accepted --base <commit>");
      }

      const outside = await accepted(["--base", base], parent);
      expect([outside.code, outside.stdout]).toEqual([2, ""]);
      expect(outside.stderr).toContain("no .factory folder found");
    });
  });
});
