import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "../../../src/cli/commands.ts";
import { step } from "../../support/status-facts.ts";
import { CLONED, line, LOCAL, SPECIFIED, T_LANDED, withStatusRepo } from "../../support/status-repo.ts";
import { fx, git, STEPS } from "../../support/story-repo.ts";

const WAVES = "docs/bootstrap/03-waves.md";
const COMMANDS = "docs/kernel/fx-commands.md";
const MARKERS = "# Waves\n\n<!-- plan-table: W1 -->\n<!-- /plan-table -->\n\n<!-- plan-table: W2 -->\n<!-- /plan-table -->\n";
const PROJECT = "format: 1\nproject:\n  id: demo\n  autonomy_level: L1\ncomponents:\n  kernel: {}\n";
const UNDOCUMENTED = "status";

async function write(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

async function commit(root: string, message: string): Promise<void> {
  await git(["add", "-A"], root);
  await git(["commit", "-q", "-m", message], root);
}

/** The command reference with a section for each of `names`. */
function reference(names: readonly string[]): string {
  return ["# fx commands", "", ...names.flatMap((name) => [`## \`fx ${name}\``, `What fx ${name} does.`, ""])].join("\n");
}

/**
 * S-4's repository made consistent on `main`: every story landed (every request merged), the project's autonomy level
 * that of the records, `docs/bootstrap/03-waves.md` holding the tables `fx plan render` writes, and
 * `docs/kernel/fx-commands.md` documenting `names`.
 */
async function consistent(root: string, names: readonly string[]): Promise<void> {
  const landed = [`${SPECIFIED}/S-1`, `${LOCAL}/S-1`, `${LOCAL}/S-2`, `${CLONED}/S-1`].map((target) => line(step(T_LANDED, target, "landed")));
  await appendFile(join(root, STEPS), landed.join(""));
  await write(root, ".factory/project.yaml", PROJECT);
  await write(root, WAVES, MARKERS);
  await write(root, COMMANDS, reference(names));
  const render = await fx(["plan", "render"], root);
  expect(render.code).toBe(0);
  await commit(root, "state: every request merged");
}

describe("fx status check over the documents", () => {
  it("REQ-044/S-6/AC-3 exits 0 when every registered command is documented and 1 with EXIT_COMMAND_UNDOCUMENTED when one is not", async () => {
    const names = defaultRegistry()
      .list()
      .map((command) => command.name);
    expect(names).toContain(UNDOCUMENTED);

    await withStatusRepo(async ({ root }) => {
      await consistent(root, names);

      const documented = await fx(["status", "check", "--json"], root);

      expect(documented.code).toBe(0);
    });

    await withStatusRepo(async ({ root }) => {
      await consistent(
        root,
        names.filter((name) => name !== UNDOCUMENTED),
      );

      const result = await fx(["status", "check", "--json"], root);

      expect(result.code).toBe(1);
      const doc = JSON.parse(result.stdout) as { problems: readonly { code: string }[] };
      expect(doc.problems.map((problem) => problem.code)).toEqual(["EXIT_COMMAND_UNDOCUMENTED"]);
      expect(JSON.stringify(doc.problems[0])).toContain(UNDOCUMENTED);
    });
  });
});
