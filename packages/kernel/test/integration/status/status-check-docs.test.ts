import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRegistry } from "../../../src/cli/commands.ts";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { gate, step } from "../../support/status-facts.ts";
import { branchFrom, CLONED, line, LOCAL, LOCAL_BRANCH, MAIN_STEPS, requestOf, SPECIFIED, statusDocument, T_GATE, T_LANDED, withStatusRepo } from "../../support/status-repo.ts";
import { fx, git, STEPS } from "../../support/story-repo.ts";

const WAVES = "docs/bootstrap/03-waves.md";
const COMMANDS = "docs/kernel/fx-commands.md";
const MARKERS = "# Waves\n\n<!-- plan-table: W1 -->\n<!-- /plan-table -->\n\n<!-- plan-table: W2 -->\n<!-- /plan-table -->\n";
const PROJECT = "format: 1\nproject:\n  id: demo\n  autonomy_level: L1\ncomponents:\n  kernel: {}\n";
const UNDOCUMENTED = "status";
const GATES = ".factory/state/gates.jsonl";
const REQUEST = `.factory/requests/${SPECIFIED}/request.md`;
const STORY = `.factory/requests/${SPECIFIED}/stories/S-1.md`;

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
 * `docs/kernel/fx-commands.md` documenting `names`. The stories of `unbuilt` are left specified.
 */
async function consistent(root: string, names: readonly string[], unbuilt: readonly string[] = []): Promise<void> {
  const targets = [`${SPECIFIED}/S-1`, `${LOCAL}/S-1`, `${LOCAL}/S-2`, `${CLONED}/S-1`].filter((target) => !unbuilt.includes(target));
  const landed = targets.map((target) => line(step(T_LANDED, target, "landed")));
  await appendFile(join(root, STEPS), landed.join(""));
  await write(root, ".factory/project.yaml", PROJECT);
  await write(root, WAVES, MARKERS);
  await write(root, COMMANDS, reference(names));
  const render = await fx(["plan", "render"], root);
  expect(render.code).toBe(0);
  await commit(root, "state: every request merged");
}

/** Appends a passing specs gate of `SPECIFIED/S-1` over its two files as they are now. */
async function passGate(root: string): Promise<void> {
  const fingerprints = Object.fromEntries(await Promise.all([REQUEST, STORY].map(async (path) => [path, fingerprintText(await readFile(join(root, path), "utf8"))] as const)));
  await appendFile(join(root, GATES), line({ ...gate(T_GATE, `${SPECIFIED}/S-1`), fingerprints }));
}

describe("fx status check over the documents", () => {
  it("REQ-044/S-6/AC-3 judges an amendment not on main yet with the gate records of the checked-out files", async () => {
    await withStatusRepo(async ({ root }) => {
      await passGate(root);
      await consistent(
        root,
        defaultRegistry()
          .list()
          .map((command) => command.name),
        [`${SPECIFIED}/S-1`],
      );
      await git(["switch", "-q", "-c", "amend"], root);
      await appendFile(join(root, STORY), "It works, and more.\n");

      const edited = await fx(["status", "check", "--json"], root);
      await passGate(root);
      await commit(root, "amend: the story and its gate");
      const gated = await fx(["status", "check", "--json"], root);

      expect((JSON.parse(edited.stdout) as { problems: readonly { code: string }[] }).problems.map((problem) => problem.code)).toEqual(["EXIT_GATE_STALE"]);
      expect(gated.stdout).toContain(`"problems":[]`);
      expect(gated.code).toBe(0);
    });
  });

  it("REQ-044/S-6/AC-3 reads the architecture gate of a request with an open pull request, until all its stories have landed on main", async () => {
    const [first, second] = ["S-1", "S-2"].map((story) => line(step(T_LANDED, `${LOCAL}/${story}`, "landed"))) as [string, string];
    await withStatusRepo(async ({ root }) => {
      const names = defaultRegistry()
        .list()
        .map((command) => command.name);
      await write(root, `.factory/requests/${LOCAL}/architecture.md`, "# Plan\n");
      await consistent(root, names, [`${LOCAL}/S-1`, `${LOCAL}/S-2`]);
      // The branch holds code that main never gets, as the branch of an amended request does.
      await branchFrom(root, LOCAL_BRANCH, { [STEPS]: MAIN_STEPS + first + second + line(step(T_LANDED, LOCAL, "pr_opened")), "src/new.ts": "export {};\n" });
      const open = await fx(["status", "check", "--json"], root);
      await appendFile(join(root, STEPS), first);
      await fx(["plan", "render"], root);
      await commit(root, "land: the first story of the open request");
      const partly = await fx(["status", "check", "--json"], root);
      await appendFile(join(root, STEPS), second);
      await fx(["plan", "render"], root);
      await commit(root, "land: the stories of the open request");
      const states = await fx(["status", "--json"], root);
      const delivered = await fx(["status", "check", "--json"], root);

      expect(JSON.parse(open.stdout)).toMatchObject({ problems: [{ code: "EXIT_GATE_STALE", path: LOCAL }] });
      expect((JSON.parse(partly.stdout) as { problems: readonly { code: string; path: string }[] }).problems.map(({ code, path }) => [code, path]).sort()).toEqual([
        ["EXIT_GATE_STALE", LOCAL],
        ["EXIT_PARTLY_LANDED_ON_MAIN", LOCAL],
      ]);
      expect(requestOf(statusDocument(states.stdout), LOCAL)).toMatchObject({ state: "pr_open" });
      expect(delivered.stdout).toContain(`"problems":[]`);
    });
  });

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
