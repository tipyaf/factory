import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface Place {
  readonly file: string;
  readonly line?: number;
  readonly quote?: string;
  readonly whole?: true;
  readonly version?: "head" | "base";
}

export interface CommandRun {
  readonly command: string;
  readonly exit: number;
  readonly output: string;
}

export type Proof = { readonly read: string } | (CommandRun & { readonly harmless?: { readonly on: "base" } | { readonly after: string } });

export interface Finding {
  readonly id: string;
  readonly severity: "high" | "medium" | "low";
  readonly class: string;
  readonly title: string;
  readonly where: readonly Place[];
  readonly problem: string;
  readonly criterion?: string;
  readonly rule?: string;
  readonly proof: Proof;
  readonly expected: string;
  readonly closed_when: string;
  readonly status: "confirmed" | "plausible";
  readonly origin?: "this_round" | "missed_before";
}

export interface ReviewedFile {
  readonly path: string;
  readonly read: "reviewed" | "not_reviewed";
  readonly result?: "no_defect" | "reported" | "seen_not_reported";
  readonly why?: string;
  readonly seen?: string;
  readonly earlier_note?: string;
}

export interface Claim {
  readonly claim: string;
  readonly result: "holds" | "refuted" | "not_checkable";
  readonly evidence?: CommandRun | Place;
  readonly finding?: string;
}

export interface TestProof {
  readonly target: string;
  readonly wrong_build: string;
  readonly caught_by: { readonly test: string } | { readonly finding: string } | { readonly criterion: string };
}

export interface Recheck {
  readonly id: string;
  readonly result: "closed" | "open" | "withdrawn" | "stands" | "cannot_tell";
  readonly evidence: string;
  readonly where?: Place;
  readonly proof?: { readonly command: string; readonly exit: number; readonly output: string; readonly breaks?: string };
}

export interface MissedLow {
  readonly where: Place;
  readonly text: string;
}

export interface Answer {
  readonly id: string;
  readonly answer: "corrected" | "disputed" | "left";
}

export interface Answers {
  readonly format: 1;
  readonly answers: readonly Answer[];
}

export interface Review {
  readonly format: 1;
  readonly summary: string;
  readonly guarantees: readonly { readonly guarantee: string; readonly tried: readonly { readonly input: string; readonly result: string }[] }[];
  readonly files: readonly ReviewedFile[];
  readonly findings: readonly Finding[];
  readonly test_proofs: readonly TestProof[];
  readonly claims: readonly Claim[];
  readonly not_verified: readonly string[];
  readonly rechecks?: readonly Recheck[];
  readonly missed_low?: readonly MissedLow[];
}

export interface ReviewFile {
  readonly path: string;
  readonly kind: "code" | "document" | "record";
  readonly change: "added" | "modified" | "deleted" | "reverted";
}

export interface BrokenRecord {
  readonly path: string;
  readonly why: string;
}

export interface Envelope {
  readonly format: 1;
  readonly pr: number | null;
  readonly title: string;
  readonly trial: boolean;
  readonly round: number;
  readonly attempt: number;
  readonly head: string;
  readonly main: string;
  readonly merge_base: string;
  readonly changed_files: readonly ReviewFile[];
  readonly files_to_cover: readonly string[];
  readonly targets: readonly string[];
  readonly records_broken: readonly BrokenRecord[];
  readonly text_sha256: string;
  readonly schema_sha256: string;
  readonly review_kind: "code" | "documents";
  readonly facts_sha256: string;
  readonly description_sha256: string;
  readonly answers_sha256: string | null;
  readonly previous: { readonly head: string; readonly record_sha256: string } | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly mode: string | null;
  readonly limit_minutes: number | null;
  readonly replays_sha256: string | null;
  readonly since_sha256: string | null;
}

export const SESSION_STATES = ["finished", "unfinished", "declined", "ceiling", "failed"] as const;
export type SessionState = (typeof SESSION_STATES)[number];

export interface SessionSummary {
  readonly pass: 1 | 2;
  readonly attempt: number;
  readonly state: SessionState;
  readonly cost_usd: number | null;
  readonly model: string | null;
}

export interface ReplayRun {
  readonly result: "still there" | "gone" | "cannot tell";
  readonly exit: number | null;
  readonly seconds: number;
  readonly output: string;
}

export interface Replay {
  readonly id: string;
  readonly print: string;
  readonly head: string;
  readonly purpose: "finding" | "correction" | "withdrawal";
  readonly on_head: ReplayRun;
  readonly on_other: ReplayRun | null;
  readonly accepted: boolean;
}

export interface OpenFinding {
  readonly finding: Finding;
  readonly since: number;
  readonly result: "new" | "open" | "stands" | "cannot_tell";
}

export interface NotDisplayed {
  readonly path: string;
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
}

export interface Seen {
  readonly finished: boolean;
  readonly not_seen: readonly string[];
  readonly not_displayed: readonly NotDisplayed[];
}

export interface ReviewResult {
  readonly verdict: "GO" | "NO-GO" | "DECIDED-BY-USER";
  readonly blocking: readonly string[];
  readonly to_settle: readonly string[];
  readonly accepted: readonly string[];
  readonly decided_by_user: readonly string[];
  readonly low: readonly string[];
  readonly not_covered: readonly string[];
  readonly not_seen: readonly string[];
  readonly not_displayed: readonly NotDisplayed[];
  readonly records_broken: readonly BrokenRecord[];
  readonly unfinished: boolean;
  readonly undecided: readonly string[];
  readonly came_back: readonly string[];
}

export interface ReviewRecord {
  readonly format: 1;
  readonly envelope: Envelope;
  readonly review: Review;
  readonly open: readonly OpenFinding[];
  readonly result: ReviewResult;
  readonly seen: Seen;
  readonly made_by: "hand" | "run";
  // Absent in a record kept before these keys.
  readonly sessions?: readonly SessionSummary[];
  readonly replays?: readonly Replay[];
  readonly model?: string | null;
}

const CODE = "REVIEW_SHAPE";
const LIMIT = 30;
const REF = "#/$defs/";
const KEYWORDS: ReadonlySet<string> = new Set([
  "$schema", "$defs", "$ref", "title", "description", "type", "properties", "required", "additionalProperties",
  "items", "enum", "const", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "anyOf",
]);

type Node = Readonly<Record<string, unknown>>;

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const own = (node: Node, key: string): unknown => (Object.hasOwn(node, key) ? node[key] : undefined);
const member = (place: string, key: string): string => (place === "" ? key : `${place}.${key}`);
const fault = (place: string, message: string): string => `${place === "" ? "the value" : place}: ${message}`;

function schemaFaults(schema: unknown, at: string): string[] {
  if (!isNode(schema)) return [fault(at, "a schema must be an object")];
  const faults = Object.keys(schema)
    .filter((key) => !KEYWORDS.has(key))
    .map((key) => fault(at, `the schema has the unknown keyword \`${key}\``));
  const closed = own(schema, "additionalProperties");
  if (closed !== undefined && closed !== false) faults.push(fault(at, "`additionalProperties` can only be false"));
  for (const key of ["$defs", "properties"]) {
    const group = own(schema, key);
    if (isNode(group)) for (const [name, child] of Object.entries(group)) faults.push(...schemaFaults(child, member(member(at, key), name)));
  }
  const items = own(schema, "items");
  if (items !== undefined) faults.push(...schemaFaults(items, member(at, "items")));
  const branches = own(schema, "anyOf");
  if (Array.isArray(branches)) branches.forEach((child, index) => faults.push(...schemaFaults(child, `${member(at, "anyOf")}[${String(index)}]`)));
  return faults;
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function outside(schema: Node, least: string, most: string, size: number): string | undefined {
  const min = own(schema, least);
  const max = own(schema, most);
  if (typeof min === "number" && size < min) return `below the least of ${String(min)}`;
  return typeof max === "number" && size > max ? `above the limit of ${String(max)}` : undefined;
}

function scalarFault(schema: Node, value: unknown): string | undefined {
  if (Object.hasOwn(schema, "const") && value !== schema["const"]) return `must be ${JSON.stringify(schema["const"])}`;
  const choices = own(schema, "enum");
  if (Array.isArray(choices) && !choices.includes(value)) return `must be one of ${choices.join(", ")}`;
  const type = own(schema, "type");
  if (type !== undefined && typeOf(value) !== type) return `must be of the type ${JSON.stringify(type)}`;
  if (typeof value === "string") return outside(schema, "minLength", "maxLength", Array.from(value).length);
  if (typeof value === "number") return outside(schema, "minimum", "maximum", value);
  return Array.isArray(value) ? outside(schema, "minItems", "maxItems", value.length) : undefined;
}

function objectFaults(schema: Node, value: Node, place: string, defs: Node): string[] {
  const properties = own(schema, "properties");
  const known = isNode(properties) ? properties : {};
  const required = own(schema, "required");
  const faults: string[] = [];
  for (const key of Array.isArray(required) ? (required as string[]) : []) {
    if (!Object.hasOwn(value, key)) faults.push(fault(place, `missing key \`${key}\``));
  }
  for (const [key, child] of Object.entries(value)) {
    if (Object.hasOwn(known, key)) faults.push(...valueFaults(known[key], child, member(place, key), defs));
    else if (own(schema, "additionalProperties") === false) faults.push(fault(place, `unknown key \`${key.slice(0, 100)}\``));
  }
  return faults;
}

/** The faults of the branch that is closest to the value. */
function unionFaults(branches: readonly unknown[], value: unknown, place: string, defs: Node): string[] {
  const all = branches.map((branch) => valueFaults(branch, value, place, defs));
  return all.reduce((best, faults) => (faults.length < best.length ? faults : best));
}

function valueFaults(schema: unknown, value: unknown, place: string, defs: Node): string[] {
  if (!isNode(schema)) return [fault(place, "the schema has no shape for it")];
  const ref = own(schema, "$ref");
  if (typeof ref === "string") return valueFaults(own(defs, ref.slice(REF.length)), value, place, defs);
  const branches = own(schema, "anyOf");
  if (Array.isArray(branches) && branches.length > 0) return unionFaults(branches, value, place, defs);
  const scalar = scalarFault(schema, value);
  if (scalar !== undefined) return [fault(place, scalar)];
  if (isNode(value)) return objectFaults(schema, value, place, defs);
  if (!Array.isArray(value) || own(schema, "items") === undefined) return [];
  const faults: string[] = [];
  for (const [index, item] of value.entries()) {
    if (faults.length >= LIMIT) break;
    faults.push(...valueFaults(schema["items"], item, `${place}[${String(index)}]`, defs));
  }
  return faults;
}

const refused = (faults: readonly string[]): { readonly problems: readonly Problem[] } => ({
  problems: faults.slice(0, LIMIT).map((message) => problem(CODE, message, 1)),
});

/** `value` when it has the shape of the definition `name` of `schema`, else one problem for each fault. */
export function conform(schema: unknown, name: string, value: unknown): { readonly value: unknown } | { readonly problems: readonly Problem[] } {
  const unknown = schemaFaults(schema, "");
  if (unknown.length > 0) return refused(unknown);
  const defs = isNode(schema) && isNode(schema["$defs"]) ? schema["$defs"] : {};
  const faults = valueFaults(own(defs, name), value, "", defs);
  return faults.length === 0 ? { value } : refused(faults);
}
