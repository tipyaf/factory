import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./temp-workspace.ts";

/** REQ-068: a review of round 1 on a small change (a story and its test), as JSON values that a test may alter. */

export type Json = Record<string, unknown>;

export const SCHEMA_PATH = "packages/kernel/playbooks/pull-request-review/findings.schema.json";
export const HEAD = "a1".repeat(20);
export const STORY_FILE = ".factory/requests/REQ-010/stories/S-1.md";
export const TEST_FILE = "packages/kernel/test/unit/math.test.ts";
export const CRITERION = "REQ-010/S-1/AC-2";

export function schemaText(): string {
  return readFileSync(join(repoRoot, SCHEMA_PATH), "utf8");
}

export function reviewSchema(): Json {
  return JSON.parse(schemaText()) as Json;
}

/** The keys that REQ-070/S-1 added to the envelope and to the record. */
export const ENVELOPE_KEYS = ["model", "effort", "mode", "limit_minutes", "replays_sha256", "since_sha256"];
export const RECORD_KEYS = ["sessions", "replays", "model"];

export const without = (value: Json, keys: readonly string[]): Json => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

/** The schema as it was before REQ-070/S-1. */
export function olderSchema(): string {
  const schema = reviewSchema();
  const definitions = schema["$defs"] as Record<string, Json>;
  const older = (name: string, keys: readonly string[]): Json => {
    const { required, properties, ...others } = definitions[name] as { required: string[]; properties: Json };
    return { ...others, required: required.filter((key) => !keys.includes(key)), properties: without(properties, keys) };
  };
  const record = older("record", RECORD_KEYS);
  record["properties"] = { ...(record["properties"] as Json), made_by: { const: "hand" } };
  return JSON.stringify({ ...schema, $defs: { ...definitions, envelope: older("envelope", ENVELOPE_KEYS), record } });
}

/** A copy of `value` with `next` at `path`, for example `findings[0].title`; `undefined` removes the key. */
export function edited(value: Json, path: string, next: unknown): Json {
  const copy = structuredClone(value);
  const keys = path.match(/[^.[\]]+/g) ?? [];
  const last = keys.pop() ?? "";
  let node: unknown = copy;
  for (const key of keys) node = (node as Json)[key];
  if (typeof node !== "object" || node === null) throw new Error(`no such place: ${path}`);
  if (next === undefined) Reflect.deleteProperty(node, last);
  else Reflect.set(node, last, next);
  return copy;
}

export function reviewEnvelope(changes: Json = {}): Json {
  const sha256 = "0c".repeat(32);
  return {
    format: 1,
    pr: null,
    title: "Halve a number",
    trial: true,
    round: 1,
    attempt: 1,
    head: HEAD,
    main: "b2".repeat(20),
    merge_base: "c3".repeat(20),
    changed_files: [
      { path: STORY_FILE, kind: "document", change: "modified" },
      { path: TEST_FILE, kind: "code", change: "modified" },
    ],
    files_to_cover: [STORY_FILE, TEST_FILE],
    targets: [CRITERION, TEST_FILE],
    records_broken: [],
    text_sha256: sha256,
    schema_sha256: sha256,
    review_kind: "code",
    facts_sha256: sha256,
    description_sha256: sha256,
    answers_sha256: null,
    previous: null,
    model: null,
    effort: null,
    mode: null,
    limit_minutes: null,
    replays_sha256: null,
    since_sha256: null,
    ...changes,
  };
}

/** The line 6 of `TEST_FILE`, in the head and in the merge base. */
export const HEAD_LINE = "expect(half(4)).toBe(2);";
const BASE_LINE = "expect(half(4)).toBeDefined();";

const testText = (line: string): string[] => [
  'import { describe, expect, it } from "vitest";',
  'import { half } from "../../src/math.ts";',
  "",
  'describe("half", () => {',
  '  it("REQ-010/S-1/AC-2 halves", () => {',
  `    ${line}`,
  "  });",
  "});",
];

const TEXTS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  head: { [STORY_FILE]: ["# Halve", "Then the half is exact"], [TEST_FILE]: testText(HEAD_LINE) },
  base: { [STORY_FILE]: ["# Halve", "Then there is a half"], [TEST_FILE]: testText(BASE_LINE) },
};

export function readText(version: string, file: string): readonly string[] | undefined {
  return TEXTS[version]?.[file];
}

/** A valid review with an open medium finding, `R1-1`, and an open low one, `R1-2`, both on `TEST_FILE`. */
export function validReview(): Json {
  return {
    format: 1,
    summary: "The change makes the half exact.",
    guarantees: [{ guarantee: "The half of an even number is exact.", tried: [{ input: "4", result: "2" }] }],
    files: [
      { path: STORY_FILE, read: "reviewed", result: "no_defect" },
      { path: TEST_FILE, read: "reviewed", result: "reported" },
    ],
    findings: [
      {
        id: "R1-1",
        severity: "medium",
        class: "unproven-behaviour",
        title: "Odd numbers are never halved",
        where: [{ file: TEST_FILE, line: 6, quote: HEAD_LINE }],
        problem: "Only an even number is tried.",
        criterion: CRITERION,
        proof: { command: `grep -q "half(3)" ${TEST_FILE}`, exit: 1, output: "", harmless: { after: `echo "half(3)" >> ${TEST_FILE}` } },
        expected: "An odd number is tried too.",
        closed_when: "The test halves an odd number.",
        status: "confirmed",
      },
      {
        id: "R1-2",
        severity: "low",
        class: "false-statement",
        title: "The old assertion said nothing",
        where: [{ file: TEST_FILE, line: 6, quote: BASE_LINE, version: "base" }],
        problem: "Any value is defined.",
        proof: { read: "The assertion of the base accepts every number." },
        expected: "A note in the story.",
        closed_when: "The story says it.",
        status: "plausible",
      },
    ],
    test_proofs: [
      { target: CRITERION, wrong_build: "half returns its input", caught_by: { test: TEST_FILE } },
      { target: TEST_FILE, wrong_build: "half drops the rest of an odd number", caught_by: { finding: "R1-1" } },
    ],
    claims: [
      { claim: "Two files change.", result: "holds", evidence: { command: "git diff --stat", exit: 0, output: "2 files changed" } },
      { claim: "The half of 4 is tested.", result: "holds", evidence: { file: TEST_FILE, line: 6, quote: HEAD_LINE } },
      { claim: "Every number is tested.", result: "refuted", finding: "R1-1" },
      { claim: "Nobody used the old half.", result: "not_checkable" },
    ],
    not_verified: ["The callers outside this repository: their code would settle it."],
  };
}

/** A valid review without a finding. */
export function cleanReview(): Json {
  let review = edited(validReview(), "findings", []);
  review = edited(review, "files[1].result", "no_defect");
  review = edited(review, "test_proofs[1].caught_by", { test: TEST_FILE });
  return edited(review, "claims", []);
}

/** A review of `STORY_FILE` left unread, without a guarantee, a target or a claim. */
export function incompleteReview(): Json {
  let review = edited(cleanReview(), "files[0]", { path: STORY_FILE, read: "not_reviewed", why: "the session ended" });
  review = edited(review, "guarantees", []);
  return edited(review, "test_proofs", []);
}

/** The findings of `review` as `examine` gives them, by id. */
export function openFindings(review: Json): Map<string, Json> {
  return new Map((review["findings"] as Json[]).map((finding) => [String(finding["id"]), { finding, since: 1, result: "new" }]));
}

/** The result of a GO without a note, with `changes`. */
export function goResult(changes: Json = {}): Json {
  return {
    verdict: "GO",
    blocking: [],
    to_settle: [],
    accepted: [],
    decided_by_user: [],
    low: [],
    not_covered: [],
    not_seen: [],
    not_displayed: [],
    records_broken: [],
    unfinished: false,
    undecided: [],
    came_back: [],
    ...changes,
  };
}

/** What is kept of an earlier round: a finished review without a finding, with `changes`. */
export function reviewRecord(changes: Json = {}): Json {
  return {
    format: 1,
    envelope: reviewEnvelope(),
    review: cleanReview(),
    open: [],
    result: goResult(),
    seen: { finished: true, not_seen: [], not_displayed: [] },
    made_by: "hand",
    sessions: [],
    replays: [],
    model: null,
    ...changes,
  };
}

const jsonl = (events: readonly Json[]): string => events.map((event) => `${JSON.stringify(event)}\n`).join("");

interface ToolCall {
  /** The command of `Bash`, or the call of another tool. */
  readonly command: string | { readonly name: string; readonly input: Json };
  /** What the tool gave back: a text, or the list of blocks that some tools give. */
  readonly output: string | readonly Json[];
  /** `refused`: the output is the error of a call that failed; `none`: the call was never answered. */
  readonly answer?: "refused" | "none";
}

/** An event log of Claude Code (`stream-json`) where the session said `said` and ran `calls`, a list being the calls of one message; `end` alters its last event. */
export function sessionLog(calls: readonly (ToolCall | readonly ToolCall[])[], said = "I read the change.", end: Json = {}): string {
  const session = { session_id: "a12cbb26-27d8-4079-8235-1c602665df6f" };
  const assistant = (id: string, block: Json): Json => ({
    type: "assistant",
    message: { model: "claude-opus-5-5", id, type: "message", role: "assistant", content: [block], usage: { input_tokens: 2, output_tokens: 4 } },
    parent_tool_use_id: null,
    ...session,
  });
  return jsonl([
    { type: "system", subtype: "init", cwd: "/work", tools: ["Bash", "Read"], model: "claude-opus-5-5", claude_code_version: "2.1.307", ...session },
    assistant("msg_0", { type: "text", text: said }),
    ...calls.flatMap((group, index) => {
      const asked = [group].flat().map((call, place) => ({ ...call, id: `toolu_${String(index)}_${String(place)}` }));
      return [
        ...asked.map(({ command, id }) => assistant(`msg_${String(index + 1)}`, { type: "tool_use", id, ...(typeof command === "string" ? { name: "Bash", input: { command } } : command) })),
        ...asked
          .filter(({ answer }) => answer !== "none")
          .map(({ id, output, answer }) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output, is_error: answer === "refused" }] }, parent_tool_use_id: null, ...session })),
      ];
    }),
    { type: "result", subtype: "success", is_error: false, num_turns: calls.length + 1, result: "done", terminal_reason: "completed", ...session, ...end },
  ]);
}
