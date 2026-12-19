import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from "yaml";
import { isNonEmptyString, problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { isStage, REQUIRED_ITEMS, requiredItems, STORY_TARGET, targetKind, type Stage, type TargetKind } from "./required-items.ts";

export { STORY_TARGET };
export const TARGET = STORY_TARGET;

export interface ChecklistItem {
  readonly id: string;
  readonly state: "covered" | "missing";
  readonly anchor?: string;
  readonly reason?: string;
  /** Line of the item in the checklist file. */
  readonly line: number;
}

export interface Checklist {
  readonly stage: Stage;
  readonly target: string;
  /** The well-formed items, in file order. */
  readonly items: readonly ChecklistItem[];
}

export interface ChecklistCheck {
  readonly problems: readonly Problem[];
  /** Present when `stage`, `target` and `items` are usable. */
  readonly checklist?: Checklist;
}

const KEYS = ["format", "stage", "target", "items"];
const ITEM_KEYS = new Set(["id", "state", "anchor", "reason"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The well-formed item, or the reason it is not. */
function readItem(value: unknown, line: number): ChecklistItem | string {
  if (!isRecord(value)) return "an item must be a mapping";
  const unknown = Object.keys(value).find((key) => !ITEM_KEYS.has(key));
  if (unknown !== undefined) return `unknown item key \`${unknown}\``;
  const id = value["id"];
  const state = value["state"];
  const link = value["anchor"];
  const reason = value["reason"];
  if (!isNonEmptyString(id)) return "an item needs an `id`";
  if (state === "covered") {
    if (!isNonEmptyString(link)) return `item \`${id}\` is covered but has no \`anchor\``;
    const item: ChecklistItem = { id, state, anchor: link, line };
    return item;
  }
  if (state === "missing") {
    if (!isNonEmptyString(reason)) return `item \`${id}\` is missing but has no \`reason\``;
    const item: ChecklistItem = { id, state, reason, line };
    return item;
  }
  return `item \`${id}\` has state ${JSON.stringify(state)}; use covered or missing`;
}

function compareItems(stage: Stage, kind: TargetKind, ids: readonly { id: string; line: number }[], itemsLine: number): Problem[] {
  const problems: Problem[] = [];
  const required = requiredItems(stage, kind);
  const seen = new Set<string>();
  for (const { id, line } of ids) {
    if (seen.has(id)) problems.push(problem("CHECKLIST_ITEM_DUPLICATE", `item \`${id}\` is listed twice`, line));
    else if (!required.includes(id)) problems.push(problem("CHECKLIST_ITEM_UNKNOWN", `item \`${id}\` is not required by stage ${stage}`, line));
    seen.add(id);
  }
  for (const id of required) {
    if (!seen.has(id)) problems.push(problem("CHECKLIST_ITEM_MISSING", `required item \`${id}\` is missing`, itemsLine));
  }
  return problems;
}

/** Checks the text of a gate checklist (`checklists/<stage>-S-<n>.yaml`). Pure. */
export function checkChecklistText(text: string): ChecklistCheck {
  const lineCounter = new LineCounter();
  const document = parseDocument(text.replace(/\r\n/g, "\n").trimEnd(), { lineCounter });
  const lineOf = (node: Node | null | undefined): number =>
    node?.range === undefined || node.range === null ? 1 : lineCounter.linePos(node.range[0]).line;
  const error = document.errors[0];
  if (error !== undefined) {
    const message = error.message.split("\n")[0] ?? error.code;
    return { problems: [problem("YAML_INVALID", message, error.linePos?.[0].line ?? 1)] };
  }
  const root = document.contents;
  if (!isMap(root)) return { problems: [problem("CHECKLIST_INVALID", "a checklist must be a mapping of keys to values", 1)] };
  const keyLines = new Map<string, number>();
  for (const pair of root.items) if (isScalar(pair.key)) keyLines.set(String(pair.key.value), lineOf(pair.key));
  const data = document.toJS() as Record<string, unknown>;
  const problems: Problem[] = [];
  const has = (key: string): boolean => Object.hasOwn(data, key);
  const lineFor = (key: string): number => keyLines.get(key) ?? 1;

  for (const key of KEYS) if (!has(key)) problems.push(problem("KEY_MISSING", `missing key \`${key}\``, 1));
  for (const key of Object.keys(data)) {
    if (!KEYS.includes(key)) problems.push(problem("UNKNOWN_KEY", `unknown key \`${key}\``, lineFor(key)));
  }
  if (has("format") && data["format"] !== 1) {
    problems.push(problem("FORMAT_UNSUPPORTED", `format ${JSON.stringify(data["format"])} is not supported; use 1`, lineFor("format")));
  }
  const stage = data["stage"];
  if (has("stage") && !isStage(stage)) {
    problems.push(problem("STAGE_UNKNOWN", `stage ${JSON.stringify(stage)} has no gate; use ${Object.keys(REQUIRED_ITEMS).join(" or ")}`, lineFor("stage")));
  }
  const target = data["target"];
  const kind = typeof target === "string" ? targetKind(target) : undefined;
  if (has("target") && kind === undefined) {
    problems.push(problem("TARGET_INVALID", "`target` must be a request ID such as `REQ-002` or a full story ID such as `REQ-002/S-1`", lineFor("target")));
  } else if (isStage(stage) && kind !== undefined && (kind === "request" ? stage === "build" : stage === "acceptance" || stage === "design" || stage === "architecture" || stage === "breakdown")) {
    const message = kind === "story" ? `stage ${stage} gates a request, not a story` : `stage ${stage} gates a story, not a request`;
    problems.push(problem("TARGET_STAGE_MISMATCH", message, lineFor("target")));
  }

  const itemsNode = root.get("items", true);
  if (has("items") && !isSeq(itemsNode)) {
    problems.push(problem("CHECKLIST_INVALID", "`items` must be a list", lineFor("items")));
  }
  if (!isSeq(itemsNode)) return { problems };
  const values = data["items"] as unknown[];
  const items: ChecklistItem[] = [];
  const ids: { id: string; line: number }[] = [];
  itemsNode.items.forEach((node, index) => {
    const line = lineOf(node as Node);
    const value = values[index];
    if (isRecord(value) && isNonEmptyString(value["id"])) ids.push({ id: value["id"], line });
    const read = readItem(value, line);
    if (typeof read === "string") problems.push(problem("ITEM_INVALID", read, line));
    else items.push(read);
  });
  if (isStage(stage)) problems.push(...compareItems(stage, kind ?? "story", ids, lineFor("items")));
  for (const item of items) {
    if (item.state === "missing") {
      problems.push(problem("ITEM_NOT_COVERED", `item \`${item.id}\` is not covered: ${item.reason ?? ""}`, item.line));
    }
  }
  if (!isStage(stage) || typeof target !== "string") return { problems };
  return { problems, checklist: { stage, target, items } };
}
