import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { checklistText as architectureChecklist, planText, withArchitectRepo } from "./architect-repo.ts";
import { BREAKDOWN, CHECKLIST as BREAKDOWN_CHECKLIST, checklistText as breakdownChecklist } from "./planner-repo.ts";
import { put, text } from "./schedule-state.ts";
import { judges, LINE_ITEMS, NO_PROBE_LINE, REQUEST_ITEMS, SECURITY_LINE, STORY_ITEMS } from "./spec-correct.ts";
import { requestChecklist } from "./spec-write-repo.ts";
import { fakeClaude, fx, git, PROJECT_FILES, REQ, STORY, type FakeClaude, type FakeRun } from "./story-repo.ts";

/** REQ-076/S-2: a W3 bug made by `fx request new`, and the stand-in agents that take it past its specs gate. */

const PROJECT = ".factory/project.yaml";
const REQUESTS = ".factory/requests";
const SECURITY_CHECKLIST = "docs/security.md";

export { NO_PROBE_LINE, SECURITY_LINE };

/** Why the verifier refuses S-1. */
export const REFUSAL_REASON = "AC-1 cannot be checked";

const STORY_CHECKLIST = `${REQ}/checklists/specs-S-1.yaml`;

/** One story, the one of `planText`. */
const BREAKDOWN_TEXT = ["---", "format: 1", "request: REQ-010", "---", "## Stories", "### S-1 — Double and half", "Component: kernel", "Depends on: none", "Needs: N-1", ""].join("\n");

export interface NewBug {
  readonly root: string;
  /** The ID `fx request new` gave: never `REQ-010`, which it keeps for fixtures. */
  readonly id: string;
  readonly requestPath: string;
  /** The planner, the architect, the spec writer and the verifier, in the order of their runs. */
  readonly fake: FakeClaude;
}

/** The fixture files of REQ-010, for the request `id`. */
function filesOf(id: string, files: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, content]) => [path.replaceAll("REQ-010", id), content.replaceAll("REQ-010", id)]));
}

const STORY_TEXT = `${PROJECT_FILES[STORY] ?? ""}\n`;

/** A correction run that adds `sentence` to the story S-1 of the request `id`. */
function corrects(id: string, sentence: string): FakeRun {
  return { write: filesOf(id, { [STORY]: STORY_TEXT.replace("## Acceptance criteria\n", `${sentence}\n## Acceptance criteria\n`) }), force: true };
}

/** The stand-ins once a person answered (REQ-076/S-4): one correction run, then a verifier that passes every item. */
export function passingAfterAnswer({ root, id }: NewBug): Promise<FakeClaude> {
  return fakeClaude(join(root, "..", "fake-answered"), [corrects(id, "Half of 8 is 4."), judges(STORY_ITEMS), judges([...REQUEST_ITEMS, ...LINE_ITEMS])]);
}

/** The planner's run on the request `id`: a valid breakdown and its checklist. */
export function plans(id: string): FakeRun {
  return { write: filesOf(id, { [BREAKDOWN]: BREAKDOWN_TEXT, [BREAKDOWN_CHECKLIST]: breakdownChecklist() }) };
}

/** A project whose component has no screen and whose verifier judges the stages `verify`, committed. */
async function configure(root: string, verify: string): Promise<void> {
  const project = (PROJECT_FILES[PROJECT] ?? "").replace("    path: packages/kernel\n", "    path: packages/kernel\n    has_screens: false\n");
  await put(root, PROJECT, `${project}paths:\n  security_checklist: ${SECURITY_CHECKLIST}\ngates:\n  verify: [${verify}]\n`);
  await put(root, SECURITY_CHECKLIST, "| Id | Requirement |\n|---|---|\n| SEC-001 | No secret |\n| SEC-150 | The gate |\n");
  await put(root, ".factory/plan.yaml", 'format: 1\nlots:\n  - id: "3.1"\n    wave: W3\n    requests: []\n    summary: "Small bugs"\n');
  await git(["add", "-A"], root);
  await git(["commit", "-q", "-m", "configure"], root);
}

/**
 * Makes the project and the request, and gives them to `fn`; removes everything afterwards. With `refusals`, the spec
 * writer first leaves the probe line out and the verifier first refuses S-1 (REQ-076/S-3): each is corrected in one run. With
 * `asks`, the verifier refuses S-1 each time, after both correction rounds too (REQ-076/S-4). `verify` lists the judged stages.
 */
export async function withNewBug(fn: (bug: NewBug) => Promise<void>, { refusals = false, asks = false, verify = "specs" }: { readonly refusals?: boolean; readonly asks?: boolean; readonly verify?: string } = {}): Promise<void> {
  await withArchitectRepo(async ({ parent, root }) => {
    await rm(join(root, REQ), { recursive: true });
    await configure(root, verify);
    const made = await fx(["request", "new", "bug", "--title", "Double and half", "--wave", "W3", "--component", "kernel", "--need", "Half of 4 is shown as 3."], root);
    const [id = "", ...others] = await readdir(join(root, REQUESTS));
    if (made.code !== 0 || id === "" || others.length > 0) throw new Error(`fx request new failed: ${made.stdout}${made.stderr}`);

    // A person puts the request in the backlog: the scheduler ignores one with no record that is not listed.
    await put(root, ".factory/backlog.yaml", `format: 1\norder: [${id}]\n`);

    const requestPath = `${REQUESTS}/${id}/request.md`;
    const before = await text(root, requestPath);
    const oneLine = `${before.replace("None yet.", "- S-1 — Double and half")}\n## Notes\n${SECURITY_LINE}\n`;
    const written = `${oneLine}${NO_PROBE_LINE}\n`;
    const refuse = judges(STORY_ITEMS, "ac-verifiable", REFUSAL_REASON);
    const corrections: readonly FakeRun[] = [
      { write: { [requestPath]: written }, force: true },
      refuse,
      corrects(id, "Half of 4 is 2."),
    ];
    const passes: readonly FakeRun[] = [judges(STORY_ITEMS), judges([...REQUEST_ITEMS, ...LINE_ITEMS])];
    const plan = planText().replace("(cites: P-1)", "(cites: CODE-004)");
    const fake = await fakeClaude(join(parent, "fake"), [
      plans(id),
      { write: filesOf(id, { [`${REQ}/architecture.md`]: plan, [`${REQ}/checklists/architecture.yaml`]: architectureChecklist() }) },
      {
        write: {
          ...filesOf(id, {
            [STORY]: STORY_TEXT,
            [STORY_CHECKLIST]: `${PROJECT_FILES[STORY_CHECKLIST] ?? ""}\n`,
            [`${REQ}/checklists/specs.yaml`]: requestChecklist(),
          }),
          [requestPath]: refusals ? oneLine : written,
        },
      },
      ...(refusals ? corrections : []),
      ...(asks ? [refuse, corrects(id, "Half of 4 is 2."), refuse, corrects(id, "Half of 6 is 3."), refuse] : passes),
    ]);
    await fn({ root, id, requestPath, fake });
  }, null);
}
