import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { askedQuestions, QUESTIONS, screenQuestion } from "../../support/screen-question.ts";
import { fx, git, stateFiles } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const REQUESTS = ".factory/requests";
const PLAN = ".factory/plan.yaml";
/** No actor is declared, and the git configuration of the computer gives no identity. */
const BARE_ENV = { FX_ACTOR: "", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/** A project of the components `kernel` and, with `second`, `web`; its commits need an accepted identity. */
function projectText(second = false): string {
  return [
    "format: 1",
    "project:",
    "  id: demo",
    "  commit_addresses: no-reply",
    "components:",
    "  kernel:",
    "    path: packages/kernel",
    ...(second ? ["  web:", "    path: packages/web"] : []),
    "",
  ].join("\n");
}

function requestText(id: string): string {
  return ["---", "format: 1", `id: ${id}`, "type: feature", "title: Older", "wave: W0", "components: [kernel]", "---", "## Need", "Why.", "## Scope", "- What.", "## Stories", "None yet.", ""].join("\n");
}

/** A plan of one lot that names `requests` in its list and `summary` in its text. */
function planText(requests: readonly string[], summary: string): string {
  return ["format: 1", "lots:", '  - id: "2.1"', "    wave: W2", `    requests: [${requests.join(", ")}]`, `    summary: "${summary}"`, ""].join("\n");
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

function requestFiles(ids: readonly string[]): Record<string, string> {
  return Object.fromEntries(ids.map((id) => [`${REQUESTS}/${id}/request.md`, requestText(id)]));
}

/** A committed repository of the project with the requests `ids` and `extra` files; removed afterwards. */
async function withRepo(ids: readonly string[], fn: (root: string) => Promise<void>, extra: Readonly<Record<string, string>> = {}): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "fx-request-new-"));
  try {
    await writeFiles(root, { ".factory/project.yaml": projectText(), ".factory/state/steps.jsonl": "", ...requestFiles(ids), ...extra });
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Commits the request `id` on no branch, goes back to `main` and returns the commit. */
async function looseCommit(root: string, id: string): Promise<string> {
  await git(["switch", "-q", "--detach", "main"], root);
  await writeFiles(root, requestFiles([id]));
  await git(["add", "-A"], root);
  await git(["commit", "-q", "-m", id], root);
  const commit = await git(["rev-parse", "HEAD"], root);
  await git(["switch", "-q", "main"], root);
  return commit;
}

/** The options of a valid command; an option set to null is left out. */
function options(changes: Readonly<Record<string, string | null>> = {}): string[] {
  const all: Record<string, string | null> = { title: "Demo", wave: "W3", component: "kernel", need: "A need.", ...changes };
  return Object.entries(all).flatMap(([name, value]) => (value === null ? [] : [`--${name}`, value]));
}

function create(root: string, args: readonly string[]): Promise<RunResult> {
  return fx(["request", "new", ...args], root, BARE_ENV);
}

/** Creates a feature and returns its id, which is the one new folder. */
async function createdId(root: string): Promise<string> {
  const before: string[] = await readdir(join(root, REQUESTS)).catch(() => []);
  const result = await create(root, ["feature", ...options()]);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  const added = (await readdir(join(root, REQUESTS))).filter((name) => !before.includes(name));
  expect(added).toHaveLength(1);
  const id = added[0] ?? "";
  expect(result.stdout).toContain(id);
  return id;
}

/** The front matter and the trimmed text of each section, in order. */
async function readRequest(root: string, id: string): Promise<{ front: unknown; sections: string[][] }> {
  const text = await readFile(join(root, REQUESTS, id, "request.md"), "utf8");
  const [, front = "", body = ""] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? [];
  const sections = body
    .split(/^## /m)
    .slice(1)
    .map((part) => [part.slice(0, part.indexOf("\n")), part.slice(part.indexOf("\n")).trim()]);
  return { front: parse(front), sections };
}

async function repoState(root: string): Promise<unknown> {
  return {
    refs: await git(["for-each-ref"], root),
    head: await git(["rev-parse", "HEAD"], root),
    status: await git(["status", "--porcelain", "--untracked-files=all"], root),
    folders: await readdir(join(root, REQUESTS), { recursive: true }),
  };
}

/** The printed lines without the usage line, which names every option whatever the fault is. */
function messages(result: RunResult): string[] {
  return (result.stdout + result.stderr).split("\n").filter((line) => line.trim() !== "" && !/^\s*usage:/i.test(line));
}

type Refusal = readonly [name: string, args: readonly string[], fault: RegExp];

async function expectRefusals(root: string, cases: readonly Refusal[]): Promise<void> {
  const before = await repoState(root);
  for (const [name, args, fault] of cases) {
    const result = await create(root, args);
    expect(result.code, `${name}: ${result.stdout}${result.stderr}`).toBe(2);
    expect(messages(result).some((line) => fault.test(line)), `${name}: ${result.stdout}${result.stderr}`).toBe(true);
    expect(await repoState(root), name).toEqual(before);
  }
}

describe("REQ-066/S-1 fx request new", () => {
  it("REQ-066/S-1/AC-1 writes a request that the checker accepts, with no actor, no identity, no record and no commit", async () => {
    await withRepo(["REQ-001", "REQ-002"], async (root) => {
      await git(["config", "--unset", "user.email"], root);
      await git(["config", "user.useConfigOnly", "true"], root);
      const refs = await git(["for-each-ref"], root);
      const state = await stateFiles(root);

      const result = await create(root, ["bug", "--title", 'Says "no": twice', "--wave", "W3", "--component", "kernel", "--need", "The gate passes twice.", "--screens", "unchanged"]);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("REQ-003");
      expect(result.stdout).toContain(`${REQUESTS}/REQ-003/request.md`);

      const { front, sections } = await readRequest(root, "REQ-003");
      expect(front).toEqual({ format: 1, id: "REQ-003", type: "bug", title: 'Says "no": twice', wave: "W3", components: ["kernel"], screens: "unchanged" });
      expect(sections).toEqual([
        ["Need", "The gate passes twice."],
        ["Scope", '- Says "no": twice'],
        ["Stories", "None yet."],
      ]);
      const check = await fx(["spec", "check", `${REQUESTS}/REQ-003`], root);
      expect(check.code, check.stdout + check.stderr).toBe(0);

      expect(await stateFiles(root)).toEqual(state);
      expect(await git(["for-each-ref"], root)).toBe(refs);
      expect(await git(["status", "--porcelain", "--untracked-files=all"], root)).toBe(`?? ${REQUESTS}/REQ-003/request.md`);
    });
  });

  it("REQ-066/S-1/AC-1 takes several components, keeps a title full of YAML signs and prints JSON", async () => {
    await withRepo(
      ["REQ-001", "REQ-002"],
      async (root) => {
        const title = "C:\\new # it's: [a, {b}] \\\" & *c";
        const result = await create(root, ["feature", ...options({ title }), "--component", "web", "--json"]);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        const printed = JSON.parse(result.stdout) as Record<string, unknown>;
        expect(Object.keys(printed).sort()).toEqual(["ok", "path", "request"]);
        expect(printed["ok"]).toBe(true);
        expect(printed["request"]).toBe("REQ-003");
        expect(String(printed["path"]).endsWith(`${REQUESTS}/REQ-003/request.md`)).toBe(true);
        const { front } = await readRequest(root, "REQ-003");
        expect(front).toEqual({ format: 1, id: "REQ-003", type: "feature", title, wave: "W3", components: ["kernel", "web"] });
      },
      { ".factory/project.yaml": projectText(true) },
    );
  });

  it("REQ-066/S-1/AC-2 skips the numbers of every branch and of the plan, and the reserved one", async () => {
    await withRepo(
      ["REQ-001"],
      async (root) => {
        await git(["update-ref", "refs/heads/other", await looseCommit(root, "REQ-004")], root);
        await git(["update-ref", "refs/remotes/origin/fx/far", await looseCommit(root, "REQ-006")], root);
        expect(await readdir(join(root, REQUESTS))).toEqual(["REQ-001"]);
        expect(await createdId(root)).toBe("REQ-009");
        expect(await createdId(root)).toBe("REQ-011");
      },
      { [PLAN]: planText(["REQ-007"], "The draft REQ-008 comes later.") },
    );
  });

  it("REQ-066/S-1/AC-2 reads each source by itself: a local branch, a remote-tracking ref, the lists and the summaries of the plan", async () => {
    await withRepo(["REQ-001"], async (root) => {
      const local = await looseCommit(root, "REQ-004");
      const remote = await looseCommit(root, "REQ-006");
      // A branch with no `.factory` folder is no problem.
      const emptyTree = await git(["hash-object", "-t", "tree", "-w", "/dev/null"], root);
      await git(["update-ref", "refs/heads/empty", await git(["commit-tree", emptyTree, "-m", "empty"], root)], root);

      await git(["update-ref", "refs/heads/other", local], root);
      expect(await createdId(root)).toBe("REQ-005");
      await git(["update-ref", "refs/remotes/origin/fx/far", remote], root);
      expect(await createdId(root)).toBe("REQ-007");
      await writeFiles(root, { [PLAN]: planText(["REQ-008"], "A lot.") });
      expect(await createdId(root)).toBe("REQ-009");
      await writeFiles(root, { [PLAN]: planText(["REQ-008"], "A lot, then REQ-012 and REQ-011.") });
      expect(await createdId(root)).toBe("REQ-013");
    });
  });

  it("REQ-066/S-1/AC-2 starts at REQ-001 with no request and no plan, and compares numbers, not texts", async () => {
    await withRepo([], async (root) => {
      expect(await createdId(root)).toBe("REQ-001");
      await writeFiles(root, requestFiles(["REQ-999", "REQ-1000"]));
      expect(await createdId(root)).toBe("REQ-1001");
    });
  });

  it("REQ-066/S-1/AC-3 refuses each wrong argument with a message that names it, and writes nothing", async () => {
    await withRepo(["REQ-001"], async (root) => {
      await expectRefusals(root, [
        ["unknown type", ["chore", ...options()], /type/i],
        ["unknown component", ["bug", ...options({ component: "web" })], /component/i],
        ["unknown wave", ["bug", ...options({ wave: "W9" })], /wave/i],
        ["screens on a feature", ["feature", ...options({ screens: "changed" })], /screens/i],
        ["a need that adds a section", ["bug", ...options({ need: "Text.\n## Scope\n- Mine." })], /need/i],
        ["a need with an open fence", ["bug", ...options({ need: "Text.\n```\ncode" })], /need/i],
        ["a need with a comment", ["bug", ...options({ need: "Text.\n<!-- hidden" })], /need holds `<!--`/],
        ["no title", ["bug", ...options({ title: null })], /title/i],
        ["a repeated --json", ["bug", ...options(), "--json", "--json"], /--json/],
      ]);
    });
  });

  it("REQ-066/S-1/AC-3 refuses the other ways around the checks, and still takes a need with a closed fence", async () => {
    await withRepo(["REQ-001"], async (root) => {
      await expectRefusals(root, [
        ["another value of screens", ["bug", ...options({ screens: "maybe" })], /screens/i],
        ["an empty title", ["bug", ...options({ title: "" })], /title/i],
        ["a title of two lines", ["bug", ...options({ title: "Demo\nwave: W0" })], /title/i],
        ["an empty need", ["bug", ...options({ need: "" })], /need/i],
        ["an open tilde fence", ["bug", ...options({ need: "Text.\n~~~\ncode" })], /need/i],
        ["a fence closed by the other sign", ["bug", ...options({ need: "Text.\n```\ncode\n~~~" })], /need/i],
        ["an indented fence", ["bug", ...options({ need: "Text.\n  ```\ncode" })], /need/i],
        ["a fence of four signs followed by three", ["bug", ...options({ need: "Text.\n````\n```\ncode" })], /need/i],
        ["a fence followed by a line with an info text", ["bug", ...options({ need: "Text.\n```\ncode\n```js" })], /need/i],
        ["a repeated option", ["bug", ...options(), "--wave", "W4"], /wave/i],
        ["an unknown option", ["bug", ...options({ colour: "red" })], /colour/i],
        ["no component", ["bug", ...options({ component: null })], /component/i],
      ]);
      const need = "Text.\n```\ncode\n```\nMore.";
      const valid = await create(root, ["bug", ...options({ need })]);
      expect(valid.code, valid.stdout + valid.stderr).toBe(0);
      expect((await readRequest(root, "REQ-002")).sections[0]).toEqual(["Need", need]);
      // An indented fence is closed by a longer line of the same sign; the shorter line between them is code.
      const nested = await create(root, ["bug", ...options({ need: "Text.\n  ````js\n```\n `````\nMore." })]);
      expect(nested.code, nested.stdout + nested.stderr).toBe(0);
    });
  });

  it("REQ-066/S-1/AC-3 prints one line per problem", async () => {
    await withRepo(["REQ-001"], async (root) => {
      const result = await create(root, ["chore", ...options({ wave: "W9", component: "web" })]);
      expect(result.code).toBe(2);
      const lines = messages(result);
      const found = [/type/i, /wave/i, /component/i].map((fault) => lines.findIndex((line) => fault.test(line)));
      expect(found, lines.join("\n")).not.toContain(-1);
      expect(new Set(found).size, lines.join("\n")).toBe(3);
    });
  });

  it("REQ-066/S-1/AC-1 writes the request on a computer that is not a box and never accepted the risk", async () => {
    await withRepo(["REQ-001"], async (root) => {
      const riskDir = await mkdtemp(join(tmpdir(), "fx-request-new-risk-"));
      try {
        // The named record does not exist: a guarded command is refused.
        const env = { ...BARE_ENV, FX_BOX_RISK_FILE: join(riskDir, "risk-accepted.json") };
        const result = await fx(["request", "new", "bug", ...options()], root, env);
        expect(result.stdout + result.stderr).not.toContain("BOX_RISK_NOT_ACCEPTED");
        expect(result.code, result.stdout + result.stderr).toBe(0);
        expect((await readRequest(root, "REQ-002")).sections[0]).toEqual(["Need", "A need."]);
      } finally {
        await rm(riskDir, { recursive: true, force: true });
      }
    });
  });
});

describe("REQ-066/S-3 fx request new for a bug in doubt", () => {
  it("REQ-066/S-3/AC-1 only a bug that says nothing about screens leaves a question", async () => {
    await withRepo(["REQ-001"], async (root) => {
      const commands = [["bug", ...options()], ["bug", ...options({ screens: "unchanged" })], ["feature", ...options()]];
      for (const args of commands) {
        const result = await create(root, args);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        expect(await askedQuestions(root), args.join(" ")).toEqual([screenQuestion("REQ-002")]);
      }
      expect((await readdir(join(root, REQUESTS))).sort()).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-004"]);
    });
  }, 60_000);

  it("REQ-066/S-3/AC-1 a questions file that cannot be read leaves no request behind a failure", async () => {
    const questions = "<<<<<<< HEAD\n";
    await withRepo(["REQ-001"], async (root) => {
      const result = await create(root, ["bug", ...options()]);
      const printed = `exit ${String(result.code)}: ${result.stdout}${result.stderr}`;
      const created = result.code === 0;
      expect((await readdir(join(root, REQUESTS))).sort(), printed).toEqual(created ? ["REQ-001", "REQ-002"] : ["REQ-001"]);
      expect(result.stdout.includes(`${REQUESTS}/REQ-002/request.md`), printed).toBe(created);
      expect((await readFile(join(root, QUESTIONS), "utf8")).startsWith(questions), printed).toBe(true);
    }, { [QUESTIONS]: questions });
  }, 60_000);

  it("REQ-066/S-3/AC-1 a bug that says whether a screen changes is created without reading the questions file", async () => {
    await withRepo(["REQ-001"], async (root) => {
      const result = await create(root, ["bug", ...options({ screens: "unchanged" })]);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect((await readdir(join(root, REQUESTS))).sort()).toEqual(["REQ-001", "REQ-002"]);
    }, { [QUESTIONS]: "<<<<<<< HEAD\n" });
  }, 60_000);
});
