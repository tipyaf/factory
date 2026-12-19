import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../../support/status-facts.ts";
import { CLONED, line, LOCAL, MERGED, SPECIFIED, T_LANDED, withStatusRepo } from "../../support/status-repo.ts";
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
});
