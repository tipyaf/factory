import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { PRIVATE_ADDRESS, PRIVATE_PARTS } from "../../support/private-address.ts";
import { fx } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

type Env = Readonly<Record<string, string>>;

/** A word of each line that holds an address: a line of a file is never quoted. */
const MARKER = "unquoted-marker";
const LINE = `${MARKER} ${PRIVATE_ADDRESS}`;
const ACCEPTED = "ada@example.com";
const PROJECT = "format: 1\ncomponents:\n  kernel:\n    path: packages/kernel\n";

interface Repo {
  readonly root: string;
  git(args: readonly string[], env?: Env): Promise<string>;
  write(files: Readonly<Record<string, string>>): Promise<void>;
  /** Writes and stages `files`, commits, and gives the sha. */
  commit(files: Readonly<Record<string, string>>, message: string, env?: Env): Promise<string>;
  /** Runs `fx check emails`, as text and with `--json`: neither output holds an address or a line of a file. */
  check(args: readonly string[]): Promise<{ readonly code: number; readonly problems: readonly Problem[]; readonly output: string }>;
}

/** A repository with no commit and no identity, on `main`, away from the git configuration and the language of the computer. */
async function withRepo(fn: (repo: Repo) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-emails-"));
  const root = join(parent, "demo");
  const home = join(parent, "home");
  const base = { HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" };
  const git: Repo["git"] = async (args, env = {}) => {
    const result = await run("git", args, root, { ...base, ...env });
    if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write: Repo["write"] = async (files) => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    await git(["add", "-A"]);
  };
  try {
    await mkdir(home);
    await mkdir(root);
    await git(["init", "-q", "-b", "main"]);
    await git(["config", "user.useConfigOnly", "true"]);
    await fn({
      root,
      git,
      write,
      commit: async (files, message, env = {}) => {
        await write(files);
        await git(["commit", "-q", "--allow-empty", "-m", message], env);
        return git(["rev-parse", "HEAD"]);
      },
      check: async (args) => {
        const text = await fx(["check", "emails", ...args], root, base);
        const json = await fx(["check", "emails", ...args, "--json"], root, base);
        const output = [text.stdout, text.stderr, json.stdout, json.stderr].join("\n");
        for (const part of [...PRIVATE_PARTS, MARKER]) expect(output).not.toContain(part);
        expect(json.code, output).toBe(text.code);
        expect([0, 1], output).toContain(json.code);
        const { problems } = JSON.parse(json.stdout) as { readonly problems: readonly Problem[] };
        for (const code of new Set(problems.map((item) => item.code))) expect(text.stdout + text.stderr).toContain(code);
        return { code: json.code, problems, output };
      },
    });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

async function identify(repo: Repo): Promise<void> {
  await repo.git(["config", "user.name", "Ada"]);
  await repo.git(["config", "user.email", ACCEPTED]);
}

/** `<code> <path>:<line>` of a problem in a file, `<code>` alone of any other. */
function places(problems: readonly Problem[]): string[] {
  return problems.map(({ code, path, line }) => (path === undefined ? code : `${code} ${path}:${String(line)}`)).sort();
}

/** The problems whose message names the commit `sha`. */
function of(problems: readonly Problem[], sha: string): Problem[] {
  return problems.filter(({ message }) => message.includes(sha.slice(0, 7)));
}

function messages(problems: readonly Problem[]): string {
  return problems.map(({ message }) => message).join("\n");
}

describe("REQ-065/S-1 fx check emails --staged", () => {
  it("REQ-065/S-1/AC-3 refuses the private identity and the staged line, then the line only, then nothing, then a missing identity", async () => {
    await withRepo(async (repo) => {
      await identify(repo);
      await repo.commit({ ".factory/project.yaml": PROJECT, "notes.txt": "one\n" }, "initial");
      // The author alone is private, so the identity gives one problem.
      await repo.git(["config", "author.email", PRIVATE_ADDRESS]);
      await repo.write({ "notes.txt": `one\ntwo\n${LINE}\n` });
      const both = await repo.check(["--staged"]);
      expect(both.code, both.output).toBe(1);
      expect(places(both.problems)).toEqual(["EMAIL_FOUND notes.txt:3", "EMAIL_IDENTITY"]);
      const identity = messages(both.problems.filter(({ code }) => code === "EMAIL_IDENTITY"));
      for (const part of ["staged", "author", "***@***", "git config user.email", "git commit --amend --reset-author"]) expect(identity).toContain(part);
      const found = messages(both.problems.filter(({ code }) => code === "EMAIL_FOUND"));
      for (const part of ["staged", "***@***"]) expect(found).toContain(part);

      await repo.git(["config", "--unset", "author.email"]);
      const line = await repo.check(["--staged"]);
      expect(line.code, line.output).toBe(1);
      expect(places(line.problems)).toEqual(["EMAIL_FOUND notes.txt:3"]);

      await repo.write({ "notes.txt": "one\ntwo\n" });
      const none = await repo.check(["--staged"]);
      expect(none.code, none.output).toBe(0);
      expect(none.problems).toEqual([]);
    });
    // No identity at all, and no commit yet: the lines are judged against the empty tree.
    await withRepo(async (repo) => {
      await repo.write({ ".factory/project.yaml": PROJECT, "notes.txt": `${LINE}\n` });
      const missing = await repo.check(["--staged"]);
      expect(missing.code, missing.output).toBe(1);
      expect(places(missing.problems)).toContain("EMAIL_IDENTITY");
      expect(places(missing.problems)).toContain("EMAIL_FOUND notes.txt:1");
    });
  });

  it("REQ-065/S-1/AC-3 during a merge judges the lines that no merged commit holds, and not the incoming ones", async () => {
    await withRepo(async (repo) => {
      await identify(repo);
      await repo.commit({ ".factory/project.yaml": PROJECT }, "initial");
      await repo.git(["switch", "-q", "-c", "side"]);
      await repo.commit({ "side.txt": `one\n${LINE}\n` }, "side");
      await repo.git(["switch", "-q", "main"]);
      await repo.commit({ "main.txt": "main\n" }, "main");
      await repo.git(["merge", "-q", "--no-ff", "--no-commit", "side"]);
      const incoming = await repo.check(["--staged"]);
      expect(incoming.code, incoming.output).toBe(0);
      expect(incoming.problems).toEqual([]);

      await repo.write({ "side.txt": `one\n${LINE}\nmore ${LINE}\n` });
      const added = await repo.check(["--staged"]);
      expect(added.code, added.output).toBe(1);
      expect(places(added.problems)).toEqual(["EMAIL_FOUND side.txt:3"]);
    });
  });

  it("REQ-065/S-1/AC-3 is not blinded by an attribute, a text conversion, an external diff or the name of a file", async () => {
    await withRepo(async (repo) => {
      await identify(repo);
      await repo.commit({ ".factory/project.yaml": PROJECT, ".gitattributes": "*.dat -diff\n*.conv diff=hide\n" }, "initial");
      for (const [key, value] of [["diff.hide.textconv", "true"], ["diff.external", "true"], ["color.ui", "always"], ["committer.email", PRIVATE_ADDRESS]] as const) {
        await repo.git(["config", key, value]);
      }
      await repo.write({ "blob.dat": `a\0b\n${LINE}\n`, "notes.conv": `${LINE}\n`, [`${PRIVATE_ADDRESS}/named.txt`]: `${LINE}\n` });
      const result = await repo.check(["--staged"]);
      expect(result.code, result.output).toBe(1);
      const found = result.problems.filter(({ code }) => code === "EMAIL_FOUND");
      expect(found).toHaveLength(3);
      expect(places(found)).toEqual(expect.arrayContaining(["EMAIL_FOUND blob.dat:2", "EMAIL_FOUND notes.conv:1"]));
      const identity = result.problems.filter(({ code }) => code === "EMAIL_IDENTITY");
      expect(identity).toHaveLength(1);
      expect(messages(identity)).toContain("committer");
    });
  });
});

/** `main` holds two commits with a private author and an address; `change` left it after the first and merged the second. */
async function changeOfMain(repo: Repo): Promise<void> {
  const privateAuthor = { GIT_AUTHOR_EMAIL: PRIVATE_ADDRESS };
  await identify(repo);
  await repo.commit({ ".factory/project.yaml": PROJECT, "old.txt": `one\ntwo\nthree\n${LINE}\n`, "both.txt": "base\n" }, "old", privateAuthor);
  await repo.git(["switch", "-q", "-c", "change"]);
  await repo.commit({ "change.txt": `write to ${ACCEPTED}\n` }, "change");
  await repo.git(["switch", "-q", "main"]);
  await repo.commit({ "later.txt": `${LINE}\n` }, "later", privateAuthor);
  await repo.git(["switch", "-q", "change"]);
  await repo.git(["merge", "-q", "--no-ff", "-m", "merge main", "main"]);
  // A rename keeps its unchanged lines unjudged.
  await repo.git(["mv", "old.txt", "moved.txt"]);
  await repo.commit({}, "rename");
}

describe("REQ-065/S-1 fx check emails --commits", () => {
  it("REQ-065/S-1/AC-4 accepts a branch whose own commits are accepted, whatever main holds", async () => {
    await withRepo(async (repo) => {
      await changeOfMain(repo);
      const byRevision = await repo.check(["--commits", "change", "--without", "main"]);
      expect(byRevision.code, byRevision.output).toBe(0);
      expect(byRevision.problems).toEqual([]);

      // The branches of the named remote only: another remote whose name starts the same is no reason to skip a commit.
      await repo.git(["update-ref", "refs/remotes/origin/main", "main"]);
      const byRemote = await repo.check(["--commits", "change", "--without-remote", "origin"]);
      expect(byRemote.code, byRemote.output).toBe(0);
      const added = await repo.commit({ "new.txt": `${LINE}\n` }, "new");
      await repo.git(["update-ref", "refs/remotes/origin-fork/change", "change"]);
      const refused = await repo.check(["--commits", "change", "--without-remote", "origin"]);
      expect(refused.code, refused.output).toBe(1);
      expect(places(of(refused.problems, added))).toEqual(["EMAIL_FOUND new.txt:1"]);
      expect(refused.problems).toHaveLength(1);
    });
  });

  it("REQ-065/S-1/AC-4 refuses a committer, a name, a message, a line removed later and a line of a merge, each with its sha", async () => {
    await withRepo(async (repo) => {
      await changeOfMain(repo);
      const committer = await repo.commit({}, "committer", { GIT_COMMITTER_EMAIL: PRIVATE_ADDRESS });
      const name = await repo.commit({}, "name", { GIT_AUTHOR_NAME: PRIVATE_ADDRESS });
      const message = await repo.commit({}, `message\n\n${LINE}`);
      const line = await repo.commit({ "gone.txt": `one\n${LINE}\n` }, "add");
      const removal = await repo.commit({ "gone.txt": "one\n" }, "remove");
      await repo.git(["switch", "-q", "-c", "topic"]);
      await repo.commit({ "both.txt": "topic\n" }, "topic");
      await repo.git(["switch", "-q", "change"]);
      await repo.commit({ "both.txt": "change\n" }, "ours");
      await expect(repo.git(["merge", "-q", "topic"])).rejects.toThrow("failed");
      const merge = await repo.commit({ "both.txt": `change\ntopic\n${LINE}\n` }, "resolve");
      expect((await repo.git(["rev-list", "--parents", "-1", merge])).split(" ")).toHaveLength(3);

      const { code, problems, output } = await repo.check(["--commits", "change", "--without", "main"]);
      expect(code, output).toBe(1);
      expect(places(of(problems, committer))).toEqual(["EMAIL_IDENTITY"]);
      expect(messages(of(problems, committer))).toContain("committer");
      expect(of(problems, name).map((item) => item.code)).toEqual(["EMAIL_FOUND"]);
      expect(messages(of(problems, name))).toContain("author name");
      expect(of(problems, message).map((item) => item.code)).toEqual(["EMAIL_FOUND"]);
      expect(messages(of(problems, message))).toContain("commit message line 3");
      expect(places(of(problems, line))).toEqual(["EMAIL_FOUND gone.txt:2"]);
      expect(of(problems, removal)).toEqual([]);
      expect(places(of(problems, merge))).toEqual(["EMAIL_FOUND both.txt:3"]);
      expect(problems).toHaveLength(5);
      for (const item of problems) expect(item.message).toContain("***@***");

      // More refused lines than a call takes arguments: the scan still ends with its problems.
      const many = await repo.commit({ "export.csv": `${PRIVATE_ADDRESS}\n`.repeat(200_000) }, "export");
      const large = await repo.check(["--commits", "change", "--without", `${many}~1`]);
      expect(large.code).toBe(1);
      expect(places(of(large.problems, many))).toContain("EMAIL_FOUND export.csv:1");
    });
  });

  it("REQ-065/S-1/AC-4 is not blinded by a replace ref or an attribute", async () => {
    await withRepo(async (repo) => {
      await changeOfMain(repo);
      const parent = await repo.git(["rev-parse", "HEAD"]);
      const clean = await repo.commit({}, "clean");
      await repo.git(["reset", "-q", "--hard", parent]);
      const hidden = await repo.commit({ ".gitattributes": "*.dat -diff\n", "blob.dat": `a\0b\n${LINE}\n` }, "hidden", { GIT_AUTHOR_EMAIL: PRIVATE_ADDRESS });
      await repo.git(["replace", hidden, clean]);
      const { code, problems, output } = await repo.check(["--commits", "change", "--without", "main"]);
      expect(code, output).toBe(1);
      expect(places(of(problems, hidden))).toEqual(["EMAIL_FOUND blob.dat:2", "EMAIL_IDENTITY"]);
      expect(problems).toHaveLength(2);

      // A local graft gives the next commit another parent: the commit object still names the hidden one.
      await repo.git(["rm", "-q", "-f", "blob.dat"]);
      const after = await repo.commit({}, "after");
      await mkdir(join(repo.root, ".git", "info"), { recursive: true });
      await writeFile(join(repo.root, ".git", "info", "grafts"), `${after} ${await repo.git(["rev-parse", "main"])}\n`);
      const grafted = await repo.check(["--commits", "change", "--without", "main"]);
      expect(grafted.code, grafted.output).toBe(1);
      expect(places(of(grafted.problems, hidden))).toEqual(["EMAIL_FOUND blob.dat:2", "EMAIL_IDENTITY"]);
    });
  });

  it("REQ-065/S-1/AC-5 refuses a revision that names no commit and a value that starts with a dash, with no text from git", async () => {
    await withRepo(async (repo) => {
      await changeOfMain(repo);
      const before = await readdir(repo.root);
      const wrong = [
        ["--commits", "missing", "--without", "main"],
        ["--commits", "change", "--without", "missing"],
        ["--commits", "change:change.txt", "--without", "main"],
        ["--commits", PRIVATE_ADDRESS, "--without", "main"],
        ["--commits", "--output=written.txt", "--without", "main"],
        ["--commits", "change", "--without", "--all"],
        ["--commits", "change", "--without-remote", "-x"],
      ];
      for (const args of wrong) {
        const { code, problems, output } = await repo.check(args);
        expect(code, output).toBe(1);
        expect(new Set(problems.map((item) => item.code)), output).toEqual(new Set(["EMAIL_SCAN_FAILED"]));
        expect(output).not.toMatch(/fatal|error:|ambiguous argument|unknown revision|Needed a single revision|usage: git/i);
      }
      expect(await readdir(repo.root)).toEqual(before);
      // A wrong use is not a scan that failed.
      for (const args of [[], ["--staged", "--commits", "change"]]) expect((await fx(["check", "emails", ...args], repo.root)).code).toBe(2);
    });
  });

  it("REQ-065/S-1/AC-5 refuses new commits with a missing object, with the exit code of git and none of its text", async () => {
    await withRepo(async (repo) => {
      await changeOfMain(repo);
      await repo.commit({ "lost.txt": "lost\n" }, "lost");
      const blob = await repo.git(["rev-parse", "HEAD:lost.txt"]);
      await rm(join(repo.root, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
      await expect(repo.git(["cat-file", "-e", blob])).rejects.toThrow("failed");
      const { code, problems, output } = await repo.check(["--commits", "change", "--without", "main"]);
      expect(code, output).toBe(1);
      expect(problems.map((item) => item.code)).toContain("EMAIL_SCAN_FAILED");
      expect(messages(problems)).toMatch(/\b128\b/);
      expect(output).not.toMatch(/fatal|error:|unable to read|bad object/i);
    });
  });

  it("REQ-065/S-1/AC-5 refuses new commits cut off by a shallow boundary and an excluded revision as the head", async () => {
    await withRepo(async (source) => {
      await identify(source);
      await source.commit({ ".factory/project.yaml": PROJECT }, "initial");
      await source.git(["switch", "-q", "-c", "change"]);
      await source.commit({}, "private author", { GIT_AUTHOR_EMAIL: PRIVATE_ADDRESS });
      await source.commit({}, "after");
      const excluded = await source.check(["--commits", "^change", "--without", "main"]);
      await withRepo(async (shallow) => {
        await shallow.git(["fetch", "-q", "--depth", "1", `file://${source.root}`, "change:refs/heads/change", "main:refs/remotes/origin/main"]);
        await shallow.git(["switch", "-q", "change"]);
        expect(await shallow.git(["rev-list", "--count", "change"])).toBe("1");
        const cut = await shallow.check(["--commits", "change", "--without", "origin/main"]);
        // Judged together, so that one accepted scan does not hide the other.
        const verdicts = [excluded, cut].map(({ code, problems }) => ({ code, problems: [...new Set(places(problems))] }));
        const refused = { code: 1, problems: ["EMAIL_SCAN_FAILED"] };
        expect(verdicts).toEqual([refused, refused]);
      });
    });
  });
});
