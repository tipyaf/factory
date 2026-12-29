import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { checklistText as architectureChecklist, planText, withArchitectRepo } from "./architect-repo.ts";
import { BREAKDOWN, CHECKLIST as BREAKDOWN_CHECKLIST, checklistText as breakdownChecklist } from "./planner-repo.ts";
import { put, text } from "./schedule-state.ts";
import { requestChecklist } from "./spec-write-repo.ts";
import { fakeClaude, fx, git, PROJECT_FILES, REQ, STORY, type FakeClaude, type FakeRun } from "./story-repo.ts";

/** REQ-076/S-2: a W3 bug made by `fx request new`, and the stand-in agents that take it past its specs gate. */

const PROJECT = ".factory/project.yaml";
const REQUESTS = ".factory/requests";
const SECURITY_CHECKLIST = "docs/security.md";

export const SECURITY_LINE = "No security item: it changes one page only.";
export const NO_PROBE_LINE = "No probe: it changes one page only.";

const STORY_CHECKLIST = `${REQ}/checklists/specs-S-1.yaml`;

/** One story, the one of `planText`. */
const BREAKDOWN_TEXT = ["---", "format: 1", "request: REQ-010", "---", "## Stories", "### S-1 — Double and half", "Component: kernel", "Depends on: none", "Needs: N-1", ""].join("\n");

export interface NewBug {
  readonly root: string;
  /** The ID `fx request new` gave: never `REQ-010`, which it keeps for fixtures. */
  readonly id: string;
  readonly requestPath: string;
  /** The planner, the architect, the spec writer, and the verifier of S-1 then of the request. */
  readonly fake: FakeClaude;
}

/** The fixture files of REQ-010, for the request `id`. */
function filesOf(id: string, files: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, content]) => [path.replaceAll("REQ-010", id), content.replaceAll("REQ-010", id)]));
}

function passes(...items: readonly string[]): FakeRun {
  return { write: { ".fx/verdict.yaml": ["format: 1", "items:", ...items.flatMap((item) => [`  - id: ${item}`, "    verdict: pass"]), ""].join("\n") } };
}

/** A project whose component has no screen and whose verifier judges `specs`, committed. */
async function configure(root: string): Promise<void> {
  const project = (PROJECT_FILES[PROJECT] ?? "").replace("    path: packages/kernel\n", "    path: packages/kernel\n    has_screens: false\n");
  await put(root, PROJECT, `${project}paths:\n  security_checklist: ${SECURITY_CHECKLIST}\ngates:\n  verify: [specs]\n`);
  await put(root, SECURITY_CHECKLIST, "| Id | Requirement |\n|---|---|\n| SEC-001 | No secret |\n| SEC-150 | The gate |\n");
  await put(root, ".factory/plan.yaml", 'format: 1\nlots:\n  - id: "3.1"\n    wave: W3\n    requests: []\n    summary: "Small bugs"\n');
  await git(["add", "-A"], root);
  await git(["commit", "-q", "-m", "configure"], root);
}

/** Makes the project and the request, and gives them to `fn`; removes everything afterwards. */
export async function withNewBug(fn: (bug: NewBug) => Promise<void>): Promise<void> {
  await withArchitectRepo(async ({ parent, root }) => {
    await rm(join(root, REQ), { recursive: true });
    await configure(root);
    const made = await fx(["request", "new", "bug", "--title", "Double and half", "--wave", "W3", "--component", "kernel", "--need", "Half of 4 is shown as 3."], root);
    const [id = "", ...others] = await readdir(join(root, REQUESTS));
    if (made.code !== 0 || id === "" || others.length > 0) throw new Error(`fx request new failed: ${made.stdout}${made.stderr}`);

    // A person puts the request in the backlog: the scheduler ignores one with no record that is not listed.
    await put(root, ".factory/backlog.yaml", `format: 1\norder: [${id}]\n`);

    const requestPath = `${REQUESTS}/${id}/request.md`;
    const before = await text(root, requestPath);
    const written = `${before.replace("None yet.", "- S-1 — Double and half")}\n## Notes\n${SECURITY_LINE}\n${NO_PROBE_LINE}\n`;
    const plan = planText().replace("(cites: P-1)", "(cites: CODE-004)");
    const fake = await fakeClaude(join(parent, "fake"), [
      { write: filesOf(id, { [BREAKDOWN]: BREAKDOWN_TEXT, [BREAKDOWN_CHECKLIST]: breakdownChecklist() }) },
      { write: filesOf(id, { [`${REQ}/architecture.md`]: plan, [`${REQ}/checklists/architecture.yaml`]: architectureChecklist() }) },
      {
        write: {
          ...filesOf(id, {
            [STORY]: `${PROJECT_FILES[STORY] ?? ""}\n`,
            [STORY_CHECKLIST]: `${PROJECT_FILES[STORY_CHECKLIST] ?? ""}\n`,
            [`${REQ}/checklists/specs.yaml`]: requestChecklist(),
          }),
          [requestPath]: written,
        },
      },
      passes("behaviour-described", "ac-verifiable"),
      passes("need-described", "scope-covered", "security-line-true", "probe-line-true"),
    ]);
    await fn({ root, id, requestPath, fake });
  }, null);
}
