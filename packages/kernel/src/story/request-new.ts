import { problem } from "../spec/common.ts";
import { findHeadings, type Problem } from "../spec/read.ts";
import { REQUEST_TYPES, SCREENS_VALUES } from "../spec/request.ts";

export const REQUEST_NEW_USAGE =
  "usage: fx request new <type> --title <text> --wave <W0..W6> --component <id> --need <text> [--screens changed|unchanged] [--json]\n";

export interface NewRequest {
  readonly type: string;
  readonly title: string;
  readonly wave: string;
  readonly components: readonly string[];
  readonly need: string;
  readonly screens?: string;
}

export type NewRequestArgs =
  | { readonly ok: true; readonly input: NewRequest }
  | { readonly ok: false; readonly problems: readonly Problem[] };

const OPTIONS = ["title", "wave", "component", "need", "screens"] as const;
const REQUIRED = ["title", "wave", "component", "need"] as const;
const WAVE = /^W[0-6]$/;
const LINE_BREAK = /[\n\r\u0085\u2028\u2029]/;
const FOLDER = /^REQ-(\d{3,})$/;
const MENTION = /REQ-(\d{3,})/g;
/** `REQ-010` is reserved for test fixtures. */
const RESERVED = 10;

function isOption(arg: string): boolean {
  return OPTIONS.some((name) => arg === `--${name}`);
}

function refused(message: string): Problem {
  return problem("ARGUMENT_INVALID", message, 1);
}

/** The values of each option, and what is wrong with the shape of the line. */
function readOptions(args: readonly string[]): { values: Map<string, string[]>; problems: Problem[] } {
  const values = new Map<string, string[]>();
  const problems: Problem[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (!isOption(arg)) {
      problems.push(refused(`unknown option or argument ${JSON.stringify(arg)}`));
      // An unknown option takes its value with it, so that the value is not reported too.
      const next = args[index + 1];
      if (arg.startsWith("--") && next !== undefined && !next.startsWith("--")) index++;
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || isOption(value)) {
      problems.push(refused(`${arg} needs a value`));
      continue;
    }
    index++;
    values.set(arg.slice(2), [...(values.get(arg.slice(2)) ?? []), value]);
  }
  for (const [name, given] of values) {
    if (name !== "component" && given.length > 1) problems.push(refused(`--${name} is given more than once`));
  }
  for (const name of REQUIRED) {
    if (!values.has(name) && !args.includes(`--${name}`)) problems.push(refused(`--${name} is missing`));
  }
  return { values, problems };
}

export function needProblems(need: string): Problem[] {
  if (need.trim() === "") return [refused("the need is empty")];
  const lines = need.split("\n");
  const problems: Problem[] = [];
  if (lines.some((line) => line.startsWith("#"))) problems.push(refused("a line of the need starts with `#`: it would add a section"));
  if (need.includes("<!--")) problems.push(refused("the need holds `<!--`: a comment could hide the sections after it"));
  // A heading placed after the need is hidden only by a fence the need leaves open.
  if (findHeadings([...lines.filter((line) => !line.startsWith("#")), "## after"], 0).length === 0) {
    problems.push(refused("the need leaves a code fence open: it would hide the sections after it"));
  }
  return problems;
}

function typeProblems(type: string | undefined): Problem[] {
  if (type === undefined) return [refused("the type is missing")];
  if ((REQUEST_TYPES as readonly string[]).includes(type)) return [];
  return [refused(`unknown type ${JSON.stringify(type)}; use ${REQUEST_TYPES.join(", ")}`)];
}

function titleProblems(title: string | undefined): Problem[] {
  if (title === undefined || (title.trim() !== "" && !LINE_BREAK.test(title))) return [];
  return [refused("the title must be one non-empty line")];
}

function waveProblems(wave: string | undefined): Problem[] {
  if (wave === undefined || WAVE.test(wave)) return [];
  return [refused(`the wave ${JSON.stringify(wave)} is not W0 to W6`)];
}

function componentProblems(components: readonly string[], declared: readonly string[]): Problem[] {
  return components
    .filter((component) => !declared.includes(component))
    .map((component) => refused(`the component ${JSON.stringify(component)} is not declared in .factory/project.yaml`));
}

function screensProblems(screens: string | undefined, type: string | undefined): Problem[] {
  if (screens === undefined) return [];
  const problems: Problem[] = [];
  if (type !== "bug") problems.push(refused("--screens is for a request of type bug only"));
  if (!(SCREENS_VALUES as readonly string[]).includes(screens)) {
    problems.push(refused(`--screens must be ${SCREENS_VALUES.join(" or ")}`));
  }
  return problems;
}

/** Judges the arguments of `fx request new` against the components the project declares. Pure. */
export function readNewRequest(args: readonly string[], declared: readonly string[]): NewRequestArgs {
  const line = args.filter((arg) => arg !== "--json");
  const [first, ...others] = line;
  const type = first === undefined || first.startsWith("--") ? undefined : first;
  const { values, problems: shape } = readOptions(type === undefined ? line : others);
  const title = values.get("title")?.[0];
  const wave = values.get("wave")?.[0];
  const components = [...new Set(values.get("component") ?? [])];
  const need = values.get("need")?.[0]?.replace(/\r\n?/g, "\n");
  const screens = values.get("screens")?.[0];
  const problems = [
    ...shape,
    ...(args.length - line.length > 1 ? [refused("--json is given more than once")] : []),
    ...typeProblems(type),
    ...titleProblems(title),
    ...waveProblems(wave),
    ...componentProblems(components, declared),
    ...(need === undefined ? [] : needProblems(need)),
    ...screensProblems(screens, type),
  ];
  if (problems.length > 0 || type === undefined || title === undefined || wave === undefined || need === undefined) {
    return { ok: false, problems };
  }
  return { ok: true, input: { type, title, wave, components, need, ...(screens === undefined ? {} : { screens }) } };
}

/** The id after the highest one among the folder names and every mention in the text of the plan. Pure. */
export function nextRequestId(folders: readonly string[], planText: string): string {
  const numbers = [
    ...folders.map((name) => Number(FOLDER.exec(name)?.[1] ?? 0)),
    ...Array.from(planText.matchAll(MENTION), (match) => Number(match[1])),
  ];
  let next = numbers.reduce((highest, number) => Math.max(highest, number), 0) + 1;
  if (next === RESERVED) next++;
  return `REQ-${String(next).padStart(3, "0")}`;
}

/** The text of the `request.md` of a new request. Pure. */
export function newRequestText(id: string, request: NewRequest): string {
  const { type, title, wave, components, need, screens } = request;
  return [
    "---",
    "format: 1",
    `id: ${id}`,
    `type: ${type}`,
    `title: ${JSON.stringify(title)}`,
    `wave: ${wave}`,
    `components: [${components.map((name) => JSON.stringify(name)).join(", ")}]`,
    ...(screens === undefined ? [] : [`screens: ${screens}`]),
    "---",
    "## Need",
    need,
    "",
    "## Scope",
    `- ${title}`,
    "",
    "## Stories",
    "None yet.",
    "",
  ].join("\n");
}
