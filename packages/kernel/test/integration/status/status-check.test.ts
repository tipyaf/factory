import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../../support/status-facts.ts";
import { branchFrom, CLONED, line, LOCAL, LOCAL_BRANCH, MERGED, SPECIFIED, T_LANDED, withStatusRepo } from "../../support/status-repo.ts";
import { fx, git, STEPS } from "../../support/story-repo.ts";

const WAVES = "docs/bootstrap/03-waves.md";
const MARKERS = "# Waves\n\n<!-- plan-table: W1 -->\n<!-- /plan-table -->\n\n<!-- plan-table: W2 -->\n<!-- /plan-table -->\n";
const PROJECT = "format: 1\nproject:\n  id: demo\n  autonomy_level: L1\ncomponents:\n  kernel: {}\n";
const T_CHECKED = "2026-12-10T13:00:00.000Z";

async function write(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

async function commit(root: string, message: string): Promise<void> {
  await git(["add", "-A"], root);
  await git(["commit", "-q", "-m", message], root);
}

/**
 * Makes S-4's repository consistent on `main`: every story landed (every request merged), the project's autonomy level
 * that of the records, and `docs/bootstrap/03-waves.md`, the only document, holding the tables `fx plan render` writes.
 */
async function consistent(root: string): Promise<void> {
  const landed = [`${SPECIFIED}/S-1`, `${LOCAL}/S-1`, `${LOCAL}/S-2`, `${CLONED}/S-1`].map((target) => line(step(T_LANDED, target, "landed")));
  await appendFile(join(root, STEPS), landed.join(""));
  await write(root, ".factory/project.yaml", PROJECT);
  await write(root, WAVES, MARKERS);
  const render = await fx(["plan", "render"], root);
  expect(render.code).toBe(0);
  await commit(root, "state: every request merged");
}

/** The second repository of AC-3: consistent, then a `request_checked` record of the merged request without `pr_opened`. */
async function drifted(root: string): Promise<void> {
  await consistent(root);
  await appendFile(join(root, STEPS), line(step(T_CHECKED, MERGED, "request_checked", { result: "pass" })));
  await commit(root, "state: request checked, no pull request record");
}

/** The number of lines of `steps.jsonl` in the working tree of `root`. */
async function stepLines(root: string): Promise<number> {
  return (await readFile(join(root, STEPS), "utf8")).split("\n").filter((row) => row !== "").length;
}

interface Row {
  readonly name: string;
  readonly run: (root: string) => Promise<void>;
}

const ROWS: readonly Row[] = [
  {
    name: "r1 a non-JSON line of main's steps.jsonl",
    run: async (root) => {
      await drifted(root);
      await appendFile(join(root, STEPS), "not json\n");
      await commit(root, "state: a broken line");
      const broken = await stepLines(root);

      const result = await fx(["status", "check"], root);
      const rows = (result.stdout + result.stderr).split("\n");

      expect.soft(result.code, "r1 exit code").toBe(1);
      const schema = rows.filter((row) => row.startsWith(`EXIT_RECORD_SCHEMA ${STEPS} `));
      expect.soft(schema, "r1 one EXIT_RECORD_SCHEMA naming steps.jsonl").toHaveLength(1);
      expect.soft(schema.join("\n"), "r1 EXIT_RECORD_SCHEMA names the line").toMatch(new RegExp(`line ${String(broken)}\\b`));
      expect.soft(rows.some((row) => row.startsWith(`EXIT_PR_RECORD_MISSING ${MERGED} `)), "r1 EXIT_PR_RECORD_MISSING").toBe(true);
      expect.soft(rows.some((row) => row.includes("STATUS_RECORDS_INVALID")), "r1 no STATUS_RECORDS_INVALID").toBe(false);
    },
  },
  {
    name: "r2 a non-JSON line of a local integration branch's steps.jsonl",
    run: async (root) => {
      await drifted(root);
      const mainSteps = await readFile(join(root, STEPS), "utf8");
      await branchFrom(root, LOCAL_BRANCH, { [STEPS]: `${mainSteps}not json\n` });
      const broken = (await stepLines(root)) + 1;

      const result = await fx(["status", "check"], root);
      const rows = (result.stdout + result.stderr).split("\n");

      expect.soft(result.code, "r2 exit code").toBe(1);
      const invalid = rows.filter((row) => row.includes("STATUS_RECORDS_INVALID"));
      expect.soft(invalid, "r2 one STATUS_RECORDS_INVALID").toHaveLength(1);
      expect.soft(invalid.join("\n"), "r2 STATUS_RECORDS_INVALID names the branch").toContain(LOCAL_BRANCH);
      expect.soft(invalid.join("\n"), "r2 STATUS_RECORDS_INVALID names the file").toContain(STEPS);
      expect.soft(invalid.join("\n"), "r2 STATUS_RECORDS_INVALID names the line").toMatch(new RegExp(`line ${String(broken)}\\b`));
      expect.soft(rows.some((row) => row.startsWith(`EXIT_PR_RECORD_MISSING ${MERGED} `)), "r2 EXIT_PR_RECORD_MISSING").toBe(true);
    },
  },
  {
    name: "r3 project.autonomy_level L7 while the latest steps.jsonl record is L1",
    run: async (root) => {
      await consistent(root);
      await write(root, ".factory/project.yaml", PROJECT.replace("autonomy_level: L1", "autonomy_level: L7"));
      await commit(root, "project: an invalid autonomy level");

      const result = await fx(["status", "check"], root);
      const rows = (result.stdout + result.stderr).split("\n");

      expect.soft(result.code, "r3 exit code").toBe(1);
      expect.soft(rows.some((row) => row.startsWith(`EXIT_LEVEL_MISMATCH ${STEPS} `)), "r3 EXIT_LEVEL_MISMATCH naming steps.jsonl").toBe(true);
    },
  },
  {
    name: "r4 a story and a lot summary changed in the working tree and fx plan render run",
    run: async (root) => {
      await consistent(root);
      const plan = await readFile(join(root, ".factory/plan.yaml"), "utf8");
      await write(root, ".factory/plan.yaml", plan.replace('summary: "Lot 2.2"', 'summary: "Lot 2.2 renamed"'));
      await write(
        root,
        `.factory/requests/${MERGED}/stories/S-3.md`,
        `---\nformat: 1\nid: S-3\nrequest: ${MERGED}\ntitle: Story S-3\ncomponent: kernel\nrules: []\n---\n## Behaviour\nIt works.\n`,
      );
      expect((await fx(["plan", "render"], root)).code, "r4 fx plan render").toBe(0);
      expect((await fx(["plan", "check"], root)).code, "r4 fx plan check").toBe(0);

      const result = await fx(["status", "check"], root);

      expect.soft(result.code, "r4 exit code").toBe(0);
      expect.soft(result.stdout, "r4 0 problems").toContain("exit check: 0 problems");
    },
  },
];

describe("fx status check", () => {
  it("REQ-044/S-5/AC-3 exits 0 with 0 problems on a consistent repository", async () => {
    await withStatusRepo(async ({ root }) => {
      await consistent(root);

      const result = await fx(["status", "check"], root);

      expect(result.code).toBe(0);
      expect(result.stdout).toContain("exit check: 0 problems");
    });
  });

  it("REQ-044/S-5/AC-3 exits 1 on a request_checked record without pr_opened, in text and in --json", async () => {
    await withStatusRepo(async ({ root }) => {
      await consistent(root);
      await appendFile(join(root, STEPS), line(step(T_CHECKED, MERGED, "request_checked", { result: "pass" })));
      await commit(root, "state: request checked, no pull request record");

      const text = await fx(["status", "check"], root);
      const json = await fx(["status", "check", "--json"], root);

      expect(text.code).toBe(1);
      expect((text.stdout + text.stderr).split("\n").some((row) => row.startsWith(`EXIT_PR_RECORD_MISSING ${MERGED} `))).toBe(true);
      expect(json.code).toBe(1);
      const doc = JSON.parse(json.stdout) as { ok: unknown; problems: readonly { code: string }[] };
      expect(doc.ok).toBe(false);
      expect(doc.problems.map((problem) => problem.code)).toEqual(["EXIT_PR_RECORD_MISSING"]);
      expect(JSON.stringify(doc.problems[0])).toContain(MERGED);
    });
  });

  it("REQ-044/S-5/AC-3 reports every problem of main past a broken line, checks the level when it is invalid, and compares the tables as fx plan check does", async () => {
    for (const row of ROWS) {
      await withStatusRepo(async ({ root }) => {
        await row.run(root);
      });
    }
  });
});
