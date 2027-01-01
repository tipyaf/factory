import type { Stage } from "../gate/required-items.ts";
import type { LotState } from "../measure/status.ts";
import type { GateRecord } from "../state/records.ts";

/** One problem of the documents (CODE-002). */
export interface DocProblem {
  readonly code: string;
  readonly path: string;
  readonly message: string;
  readonly line?: number;
}

/** What `fx status check` reads from the working tree for the documents' invariants (REQ-044/S-6). */
export interface DocFacts {
  /** The text of each document that exists, by its path from the repository root; an absent document has no key. */
  readonly files: Readonly<Record<string, string>>;
  /** The file names of a folder, by the folder's path. */
  readonly lists: Readonly<Record<string, readonly string[]>>;
  /** The command names of the `fx` registry. */
  readonly commands: readonly string[];
  /** Each story with its request's state and its `gateStatus`. */
  readonly gates: readonly { readonly story: string; readonly state: LotState; readonly status: Partial<Record<Stage, GateRecord | null>> }[];
  /** The `gateStatus` of each request that has an `architecture.md` and a story not landed on main. */
  readonly plans: readonly { readonly request: string; readonly status: Partial<Record<Stage, GateRecord | null>> }[];
}

const WAVES = "docs/bootstrap/03-waves.md";
const NEEDS = "docs/bootstrap/04-user-needs.md";
const ADRS = "docs/decisions";
const ANALYSES = "docs/analyses";
const COMMANDS = "docs/kernel/fx-commands.md";
const WORD_FILES = [WAVES, "README.md", "docs/bootstrap/README.md", ".factory/plan.yaml"];
const STATUS_WORD = /— specified|\(specified\)|\(planned|\(outline\)|img\.shields\.io\/badge\/wave-/;
const NEED_STATUS = /^(?:to discuss|to specify|specified \(REQ-\d+\)|applied \(.+\)|rejected \(.+\))$/;

function lines(text: string): string[] {
  return text.split("\n");
}

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function statusWords(docs: DocFacts): DocProblem[] {
  const problems: DocProblem[] = [];
  for (const path of WORD_FILES) {
    const text = docs.files[path];
    if (text === undefined) continue;
    lines(text).forEach((raw, index) => {
      const match = STATUS_WORD.exec(raw.replace(/(`+)(.+?)\1/g, ""));
      if (match !== null) {
        problems.push({ code: "EXIT_STATUS_WORD", path, line: index + 1, message: `${path} line ${String(index + 1)} has the status word \`${match[0]}\`; statuses are generated, not written` });
      }
    });
  }
  return problems;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function needProblems(docs: DocFacts): DocProblem[] {
  const text = docs.files[NEEDS];
  if (text === undefined) return [];
  const problems: DocProblem[] = [];
  const all = lines(text);
  const start = all.findIndex((raw) => /^##\s+Wave plan/.test(raw));
  if (start < 0) return [];
  let column = -1;
  for (let index = start + 1; index < all.length; index += 1) {
    const raw = all[index] ?? "";
    if (/^#{1,6}\s/.test(raw)) break;
    if (!raw.trim().startsWith("|")) continue;
    const row = cells(raw);
    if (column < 0) {
      column = row.indexOf("Status");
      continue;
    }
    if (column < 0 || /^[-: ]+$/.test(row.join(""))) continue;
    const status = row[column] ?? "";
    const first = row[0] ?? "";
    const where = { path: NEEDS, line: index + 1 };
    if (!NEED_STATUS.test(status)) {
      problems.push({ code: "EXIT_NEED_STATUS", ...where, message: `${first}: status \`${status}\` is not in the closed list` });
      continue;
    }
    const request = /^specified \((REQ-\d+)\)$/.exec(status)?.[1];
    if (request === undefined) continue;
    const items = first.match(/\b(?:UN|P)-\d+(?!\d)/g) ?? [];
    const body = docs.files[`.factory/requests/${request}/request.md`];
    if (body === undefined) {
      problems.push({ code: "EXIT_NEED_STATUS", ...where, message: `${first}: ${request} has no request folder on the main branch` });
    } else if (!items.some((item) => new RegExp(`\\b${escape(item)}(?!\\d)`).test(body))) {
      problems.push({ code: "EXIT_NEED_STATUS", ...where, message: `${first}: the request.md of ${request} names none of ${items.join(", ")}` });
    }
  }
  return problems;
}

function adrProblems(docs: DocFacts): DocProblem[] {
  const path = `${ADRS}/README.md`;
  const index = docs.files[path];
  if (index === undefined) return [];
  const problems: DocProblem[] = [];
  const rowed = new Set<string>();
  lines(index).forEach((raw, position) => {
    const row = cells(raw);
    const file = /\(\s*(?:\.\/)?(ADR-[^)\s#]*\.md)(?:#[^)\s]*)?\s*\)/.exec(row[0] ?? "")?.[1];
    if (!raw.trim().startsWith("|") || file === undefined) return;
    rowed.add(file);
    const text = docs.files[`${ADRS}/${file}`];
    const actual = text === undefined ? undefined : /^- Status:[ \t]*(.*?)[ \t]*$/m.exec(text)?.[1];
    const cell = row[row.length - 1] ?? "";
    if (actual !== undefined && actual !== cell) {
      problems.push({ code: "EXIT_ADR_INDEX", path, line: position + 1, message: `${file}: the index says \`${cell}\`, the file says \`${actual}\`` });
    }
  });
  for (const name of docs.lists[ADRS] ?? []) {
    if (/^ADR-.*\.md$/.test(name) && !rowed.has(name)) problems.push({ code: "EXIT_ADR_INDEX", path, message: `${name} has no row in the index` });
  }
  return problems;
}

function analysisProblems(docs: DocFacts): DocProblem[] {
  const path = `${ANALYSES}/README.md`;
  const index = docs.files[path];
  if (index === undefined) return [];
  const linked = new Set([...index.matchAll(/\]\(\s*(?:\.\/)?([^)\s#]*)(?:#[^)\s]*)?\s*\)/g)].map((match) => match[1] ?? ""));
  return (docs.lists[ANALYSES] ?? [])
    .filter((name) => name.endsWith(".md") && name !== "README.md" && !linked.has(name))
    .map((name) => ({ code: "EXIT_ANALYSIS_INDEX", path, message: `${name} is not linked by the analyses index` }));
}

function commandProblems(docs: DocFacts): DocProblem[] {
  const text = docs.files[COMMANDS];
  if (text === undefined) return [];
  const headings = new Set<string>();
  let fence: string | undefined;
  for (const raw of lines(text)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fence !== undefined) {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length) fence = undefined;
    } else if (mark !== undefined) {
      fence = mark;
    } else {
      headings.add(raw.trim());
    }
  }
  return docs.commands
    .filter((name) => !headings.has(`## \`fx ${name}\``))
    .map((name) => ({ code: "EXIT_COMMAND_UNDOCUMENTED", path: COMMANDS, message: `the command \`fx ${name}\` has no heading in ${COMMANDS}` }));
}

function staleGate(target: string, stage: Stage): DocProblem {
  return { code: "EXIT_GATE_STALE", path: target, message: `${target} has no valid ${stage} gate: none passed, or its upstream files changed` };
}

function gateProblems(docs: DocFacts): DocProblem[] {
  const specs = docs.gates.filter((item) => (item.state === "specified" || item.state === "building") && !item.status.specs);
  const plans = docs.plans.filter((item) => !item.status.architecture);
  return [...specs.map((item) => staleGate(item.story, "specs")), ...plans.map((item) => staleGate(item.request, "architecture"))];
}

/** The problems of the documents against the files they describe (invariants 3, 6, 7, 8 and 9). Pure. */
export function docInvariants(docs: DocFacts): readonly DocProblem[] {
  return [...statusWords(docs), ...gateProblems(docs), ...needProblems(docs), ...adrProblems(docs), ...analysisProblems(docs), ...commandProblems(docs)];
}
