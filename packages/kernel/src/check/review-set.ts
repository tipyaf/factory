import { sha256 } from "./review-journal.ts";

export interface DefectPlace {
  readonly file: string;
  readonly from: number;
  readonly to: number;
}

export interface Defect {
  readonly id: string;
  readonly first_seen: "first_review" | "later";
  readonly class: string;
  readonly severity: "high" | "medium" | "low";
  readonly where: readonly DefectPlace[];
  readonly text: string;
  /** Of a real case only. */
  readonly corrected_by?: string;
}

export interface SetCase {
  readonly format: 1;
  readonly id: string;
  readonly planted: boolean;
  readonly pr: number | null;
  readonly main: string;
  readonly head: string;
  readonly title: string;
  readonly description: string;
  readonly defects: readonly Defect[];
}

export const MODES = ["one", "second-pass", "joined"] as const;
export type Mode = (typeof MODES)[number];

export interface Version {
  readonly text: string;
  readonly model: string;
  readonly effort: string;
  readonly mode: Mode;
}

export interface KeptVersion extends Version {
  readonly text_sha256: string;
  readonly schema_sha256: string;
}

export interface Comparison {
  readonly format: 1;
  readonly id: string;
  readonly started_at: string;
  readonly main: string;
  readonly gate_sha256: string | null;
  readonly set_commit: string;
  readonly set_cases: readonly string[];
  readonly cases: readonly string[];
  readonly runs: number;
  readonly versions: readonly KeptVersion[];
}

type Json = Readonly<Record<string, unknown>>;
type Check = (value: unknown) => boolean;

export const CASE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const COMMIT = /^[0-9a-f]{40,64}$/;

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isText: Check = (value) => typeof value === "string" && value.trim() !== "";
const isCount: Check = (value) => Number.isInteger(value) && (value as number) > 0;
const isCommit: Check = (value) => typeof value === "string" && COMMIT.test(value);
const oneOf = (...choices: readonly unknown[]): Check => (value) => choices.includes(value);
const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.length > 0 && value.every(check);

/** Why `value` has not exactly the keys of `shape`, each with its form. */
function shapeFault(value: unknown, shape: Readonly<Record<string, Check>>, place: string): string | undefined {
  if (!isJson(value)) return `${place} is not a map`;
  const unknown = Object.keys(value).find((key) => !Object.hasOwn(shape, key));
  if (unknown !== undefined) return `${place} has the unknown key \`${unknown}\``;
  const wrong = Object.entries(shape).find(([key, check]) => !Object.hasOwn(value, key) || !check(value[key]));
  return wrong === undefined ? undefined : `${place} has no sound \`${wrong[0]}\``;
}

const PLACE: Readonly<Record<string, Check>> = { file: isText, from: isCount, to: isCount };
const isPlace: Check = (value) => shapeFault(value, PLACE, "") === undefined && (value as DefectPlace).from <= (value as DefectPlace).to;

const DEFECT: Readonly<Record<string, Check>> = {
  id: isText,
  first_seen: oneOf("first_review", "later"),
  class: isText,
  severity: oneOf("high", "medium", "low"),
  where: listOf(isPlace),
  text: isText,
};

function caseFault(value: unknown, id: string): string | undefined {
  if (!isJson(value)) return "it is not a map";
  const planted = value["planted"] === true;
  const shape = {
    format: oneOf(1),
    id: oneOf(id),
    planted: oneOf(true, false),
    pr: planted ? oneOf(null) : isCount,
    main: isCommit,
    head: isCommit,
    title: isText,
    description: (item: unknown): boolean => typeof item === "string",
    defects: (item: unknown): boolean => Array.isArray(item),
  };
  const fault = shapeFault(value, shape, "the case");
  if (fault !== undefined) return fault;
  const defects = value["defects"] as readonly unknown[];
  const defectShape = planted ? DEFECT : { ...DEFECT, corrected_by: isCommit };
  const faults = defects.map((item, index) => shapeFault(item, defectShape, `defects[${String(index)}]`));
  const found = faults.find((item) => item !== undefined);
  if (found !== undefined) return found;
  const ids = defects.map((item) => (item as Defect).id);
  return new Set(ids).size === ids.length ? undefined : "a defect id is used twice";
}

/** The case of the file `cases/<id>.json`, else why it is wrong. */
export function parsedCase(text: string, id: string): { readonly value: SetCase } | { readonly why: string } {
  if (!CASE_ID.test(id)) return { why: "the name of the file is not an id" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { why: "it is not JSON" };
  }
  const why = caseFault(value, id);
  return why === undefined ? { value: value as SetCase } : { why };
}

/** `<commit>:<model>:<effort>:<mode>`; `undefined` in any other form. */
export function parsedVersion(written: string): Version | undefined {
  const parts = written.split(":");
  const [text = "", model = "", effort = "", mode = ""] = parts;
  if (parts.length !== 4 || !parts.every((part) => part.trim() !== "") || !(MODES as readonly string[]).includes(mode)) return undefined;
  return { text, model, effort, mode: mode as Mode };
}

const GATE: Readonly<Record<string, Check>> = {
  decision: (value) => typeof value === "string" && value.length >= 1 && value.length <= 80,
  min_found: (value) => typeof value === "number" && value > 0 && value <= 1,
  max_false: (value) => typeof value === "number" && Number.isFinite(value) && value >= 0,
};

/** The print of `review.gate`, null when there is none, else why it has not its form. */
export function gatePrint(section: unknown): { readonly print: string | null } | { readonly why: string } {
  const gate = isJson(section) ? section["gate"] : undefined;
  if (gate === undefined) return { print: null };
  const why = shapeFault(gate, GATE, "review.gate");
  if (why !== undefined) return { why };
  const sorted = Object.entries(gate as Json).sort(([left], [right]) => (left < right ? -1 : 1));
  return { print: sha256(JSON.stringify(Object.fromEntries(sorted))) };
}

/** Whether a schema is older than REQ-070/S-1: its envelope has no settings, or its record no sessions. */
export function olderSchema(schemaText: string): boolean {
  let schema: unknown;
  try {
    schema = JSON.parse(schemaText);
  } catch {
    return true;
  }
  const definitions = isJson(schema) && isJson(schema["$defs"]) ? schema["$defs"] : {};
  const has = (name: string, keys: readonly string[]): boolean => {
    const definition = definitions[name];
    const properties = isJson(definition) && isJson(definition["properties"]) ? definition["properties"] : {};
    return keys.every((key) => Object.hasOwn(properties, key));
  };
  return !has("envelope", ["model", "effort", "mode", "limit_minutes"]) || !has("record", ["sessions", "model"]);
}
