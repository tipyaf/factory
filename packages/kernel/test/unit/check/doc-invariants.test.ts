import { describe, expect, it } from "vitest";
import { docInvariants } from "../../../src/check/doc-invariants.ts";

/**
 * The documents of `docInvariants`, as `fx status check` reads them from the working tree:
 * - `files`: the text of each document that exists, by its path from the repository root: the checked documents,
 *   the `ADR-*.md` files of `docs/decisions` and the `request.md` of each request folder; an absent document has no key;
 * - `lists`: the file names of a folder, by the folder's path (`docs/decisions`, `docs/analyses`);
 * - `commands`: the command names of the `fx` registry;
 * - `gates`: each story with its request's state and its `gateStatus` (`gate/run.ts`);
 * - `plans`: the `gateStatus` of each request with an `architecture.md` and a story not landed on main.
 */
type Docs = Parameters<typeof docInvariants>[0];
type Problem = ReturnType<typeof docInvariants>[number];

const WAVES = "docs/bootstrap/03-waves.md";
const NEEDS = "docs/bootstrap/04-user-needs.md";
const ADRS = "docs/decisions";
const ANALYSES = "docs/analyses";
const COMMANDS = "docs/kernel/fx-commands.md";
const REQUEST = ".factory/requests/REQ-010/request.md";

const WAVES_TEXT = "# Waves\n\n## W3 — Core\nInvariant 3 quotes `(outline)` and `— specified` in backticks.\nIt also quotes ``(outline)`` and ``(planned`` in double backticks.\n";

const NEEDS_TEXT = [
  "# User needs",
  "",
  "## Wave plan (2026-12-15)",
  "",
  "| Items | Wave | How | Status |",
  "|---|---|---|---|",
  "| UN-1 + P-2 | W2, lot 2.1 | x | specified (REQ-010) |",
  "| P-3 | W2 | x | to specify |",
  "| P-4 | W3 | x | to discuss |",
  "| P-5 | W2 | x | applied (PR #1) |",
  "| P-6 | W2 | x | rejected (user, 2026-12-15) |",
  "| P-7 | W3 | Pipe `a \\| b` in a cell | to specify |",
  "",
  "## User needs",
  "",
  "| Item | State |",
  "|---|---|",
  "| UN-9 | measuring |",
  "",
].join("\n");

const REQUEST_TEXT = "---\nformat: 1\nid: REQ-010\ntype: feature\ntitle: Demo\nwave: W2\ncomponents: [kernel]\n---\n## Need\nUN-1 asks for it.\n";

function adr(status: string): string {
  return `# ADR — A decision\n\n- Status: ${status}\n- Date: 2026-12-01\n\nText.\n`;
}

const ADR_INDEX = [
  "# Decisions (ADR)",
  "",
  "| ADR | Subject | Status |",
  "|---|---|---|",
  "| [0097](./ADR-0097-a.md#context) | A | Accepted |",
  "| [0098](ADR-0098-x.md) | X | Superseded by ADR-0099 |",
  "",
].join("\n");

const ANALYSES_INDEX = "# Analyses\n\n- [old-study.md](./old-study.md) — An old study.\n\nThe study (new-study.md) was dropped from this index.\n";

const COMMANDS_TEXT = "# fx commands\n\n## `fx help`\nPrints help.\n\n## `fx status`\nPrints the lots.\n";

function clean(): Docs {
  return {
    files: {
      [WAVES]: WAVES_TEXT,
      "README.md": "# Factory\n\nA factory.\n",
      "docs/bootstrap/README.md": "# Bootstrap\n\nThe waves.\n",
      ".factory/plan.yaml": 'format: 1\nlots:\n  - id: "2.1"\n    wave: W2\n    requests: [REQ-010]\n    summary: "A lot"\n',
      [NEEDS]: NEEDS_TEXT,
      [REQUEST]: REQUEST_TEXT,
      [`${ADRS}/README.md`]: ADR_INDEX,
      [`${ADRS}/ADR-0097-a.md`]: adr("Accepted"),
      [`${ADRS}/ADR-0098-x.md`]: adr("Superseded by ADR-0099"),
      [`${ANALYSES}/README.md`]: ANALYSES_INDEX,
      [`${ANALYSES}/old-study.md`]: "# Old study\n",
      [COMMANDS]: COMMANDS_TEXT,
    },
    lists: {
      [ADRS]: ["README.md", "ADR-0097-a.md", "ADR-0098-x.md"],
      [ANALYSES]: ["README.md", "old-study.md"],
    },
    commands: ["help", "status"],
    gates: [],
    plans: [],
  };
}

function withFiles(files: Readonly<Record<string, string>>, lists: Docs["lists"] = {}): Docs {
  const base = clean();
  return { ...base, files: { ...base.files, ...files }, lists: { ...base.lists, ...lists } };
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

describe("docInvariants", () => {
  it("REQ-044/S-6/AC-1 documents with none of the drifts return no problem", () => {
    expect(docInvariants(clean())).toEqual([]);
  });

  it("REQ-044/S-6/AC-1 status words, the needs vocabulary, the indexes and the command reference each report their problem", () => {
    const words = docInvariants(withFiles({ [WAVES]: "# Waves\n\n## W3 — Core (outline)\nInvariant 3 quotes `(outline)` in backticks.\n" }));
    expect.soft(codes(words), "(a) codes").toEqual(["EXIT_STATUS_WORD"]);
    expect.soft(words[0]?.path, "(a) path").toBe(WAVES);
    expect.soft(words[0]?.line, "(a) the heading line only").toBe(3);

    const needs = docInvariants(
      withFiles({
        [NEEDS]: NEEDS_TEXT.replace(
          "| P-3 | W2 | x | to specify |",
          "| P-3 | W2 | x | to specify |\n| P-50 | W3 | x | measuring |\n| P-51 | W2 | x | specified (REQ-010) |",
        ),
      }),
    );
    expect.soft(codes(needs), "(b) codes").toEqual(["EXIT_NEED_STATUS", "EXIT_NEED_STATUS"]);
    expect.soft(JSON.stringify(needs), "(b) names P-50").toContain("P-50");
    expect.soft(JSON.stringify(needs), "(b) names P-51").toContain("P-51");

    const index = ADR_INDEX.replace("| [0098](ADR-0098-x.md) | X | Superseded by ADR-0099 |\n", "");
    const adrs = docInvariants(withFiles({ [`${ADRS}/README.md`]: index, [`${ADRS}/ADR-0097-a.md`]: adr("Superseded by ADR-0099") }));
    expect.soft(codes(adrs), "(c) codes").toEqual(["EXIT_ADR_INDEX", "EXIT_ADR_INDEX"]);
    expect.soft(JSON.stringify(adrs), "(c) names ADR-0097").toContain("ADR-0097");
    expect.soft(JSON.stringify(adrs), "(c) names ADR-0098").toContain("ADR-0098");
    expect.soft(JSON.stringify(adrs), "(c) the status drift of ADR-0097").toContain("Superseded by ADR-0099");

    const analyses = docInvariants(withFiles({ [`${ANALYSES}/new-study.md`]: "# New study\n" }, { [ANALYSES]: ["README.md", "new-study.md", "old-study.md"] }));
    expect.soft(codes(analyses), "(d) codes").toEqual(["EXIT_ANALYSIS_INDEX"]);
    expect.soft(JSON.stringify(analyses), "(d) names the file").toContain("new-study.md");

    const commands = docInvariants(withFiles({ [COMMANDS]: "# fx commands\n\n## `fx help`\nPrints help.\n\nAn example of a section to add:\n\n```md\n## `fx status`\n```\n" }));
    expect.soft(codes(commands), "(e) codes").toEqual(["EXIT_COMMAND_UNDOCUMENTED"]);
    expect.soft(JSON.stringify(commands), "(e) names the command").toContain("status");
  });

  it("REQ-044/S-6/AC-1 an absent document is skipped", () => {
    expect(docInvariants({ files: {}, lists: {}, commands: ["help", "status"], gates: [], plans: [] })).toEqual([]);
  });
});
