import { createHash } from "node:crypto";
import { decide } from "../../src/check/review-verdict.ts";
import { goResult, reviewEnvelope, reviewRecord, schemaText, validReview, type Json } from "./review-file.ts";

/** REQ-068/S-2: a journal of a pull request as its text, its kept files and the entries that a reader gives, built without the code of the story. */

export const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const [MEDIUM_FINDING, LOW_FINDING] = validReview()["findings"] as [Json, Json];
export const MEDIUM: Json = MEDIUM_FINDING;
export const LOW: Json = LOW_FINDING;
export const HIGH: Json = { ...MEDIUM, id: "R1-3", severity: "high", class: "wrong-logic", title: "An odd number loses its rest" };

export interface RoundInput {
  readonly round: number;
  readonly attempt?: number;
  readonly head: string;
  readonly review: Json;
  /** The findings of the earlier rounds that are still open, as `OpenFinding`. */
  readonly earlier?: readonly Json[];
  /** The decisions of the journal that count for this record. */
  readonly decisions?: readonly Json[];
  /** Alters the result that `decide` gives. */
  readonly result?: Json;
  /** The schema kept with the record. */
  readonly schema?: string;
  /** Alters the envelope. */
  readonly envelope?: Json;
  /** Keys of the record that say how it was made, as `made_by` and `replays`. */
  readonly made?: Json;
}

/** The text of a journal of `lines`, whose `seq` and `previous` are computed again. */
export function chained(lines: readonly Json[]): string {
  let previous: string | null = null;
  let text = "";
  for (const [index, line] of lines.entries()) {
    const written = JSON.stringify({ ...line, seq: index + 1, previous });
    previous = sha256(written);
    text += `${written}\n`;
  }
  return text;
}

export const linesOf = (text: string): Json[] =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Json);

export class JournalBuilder {
  readonly files = new Map<string, Uint8Array>();
  readonly #lines: Json[] = [];
  readonly #contents = new Map<number, Json>();
  readonly #pr: number;
  readonly #day: number;

  /** The journal of the pull request `pr`, written on this day of December 2026. */
  constructor({ pr = 7, day = 24 }: { readonly pr?: number; readonly day?: number } = {}) {
    this.#pr = pr;
    this.#day = day;
  }

  #keep(name: string, text: string): Json {
    this.files.set(name, Buffer.from(text));
    return { name, sha256: sha256(text) };
  }

  #add(kind: string, fields: Json): this {
    const at = new Date(Date.UTC(2026, 11, this.#day, 10, this.#lines.length)).toISOString();
    this.#lines.push({ format: 1, at, kind, ...fields });
    return this;
  }

  #records(): Json[] {
    return [...this.#contents.values()];
  }

  #envelope({ round, attempt = 1, head, schema = schemaText(), envelope = {} }: RoundInput): Json {
    const last = this.#lines.findLast((line) => line["kind"] === "record");
    const answers = this.#answersFor(head);
    const previous = last === undefined || round === 1 ? null : { head: last["head"], record_sha256: (last["record"] as Json)["sha256"] };
    const answered = round === 1 || answers === undefined ? null : sha256(answers);
    return reviewEnvelope({ pr: this.#pr, trial: false, round, attempt, head, facts_sha256: sha256("facts"), schema_sha256: sha256(schema), answers_sha256: answered, previous, ...envelope });
  }

  #answersFor(head: string): string | undefined {
    const line = this.#lines.findLast((item) => item["kind"] === "answers" && item["head"] === head);
    return line === undefined ? undefined : JSON.stringify({ format: 1, answers: line["answers"] });
  }

  attempt(input: RoundInput): this {
    const { round, attempt = 1, head } = input;
    const prefix = `round-${String(round)}-attempt-${String(attempt)}`;
    const envelope = this.#envelope(input);
    const inputs = [this.#keep(`${prefix}-facts.json`, "facts")];
    const answers = this.#answersFor(head);
    if (envelope["answers_sha256"] !== null && answers !== undefined) inputs.push(this.#keep(`${prefix}-answers.json`, answers));
    return this.#add("attempt", { round, attempt, head, envelope: this.#keep(`${prefix}-envelope.json`, JSON.stringify(envelope)), inputs });
  }

  /** The end of an attempt whose session was cut. */
  attemptEnd(round: number, attempt: number): this {
    return this.#add("attempt-end", { round, attempt, state: "unfinished", cost_usd: 0.5, model: "claude-opus-5-5" });
  }

  record(input: RoundInput): this {
    const { round, attempt = 1, head, review, earlier = [], decisions = [], result = {}, schema = schemaText(), made = {} } = input;
    const envelope = this.#envelope(input);
    const open = [...earlier, ...(review["findings"] as Json[]).map((finding) => ({ finding, since: round, result: "new" }))];
    const seen = { finished: true, not_seen: [], not_displayed: [] };
    const asked: object = {
      envelope,
      review,
      open: new Map(open.map((item) => [String((item["finding"] as Json)["id"]), item])),
      seen,
      decisions,
      previous: this.#records(),
    };
    const computed: object = decide(asked as Parameters<typeof decide>[0]);
    const content = reviewRecord({ envelope, review, open, seen, result: goResult({ ...computed, ...result }), ...made });
    const prefix = `round-${String(round)}-attempt-${String(attempt)}`;
    this.#contents.set(this.#lines.length, content);
    return this.#add("record", {
      round,
      attempt,
      head,
      record: this.#keep(`${prefix}-record.json`, JSON.stringify(content)),
      report: this.#keep(`${prefix}-report.txt`, "the report"),
      logs: [this.#keep(`${prefix}-log-1.jsonl`, "the log")],
      schema: this.#keep(`${prefix}-schema.json`, schema),
    });
  }

  /** An attempt and its record. */
  round(input: RoundInput): this {
    return this.attempt(input).record(input);
  }

  answers(from: string, head: string, answers: readonly Json[]): this {
    return this.#add("answers", { from, head, answers });
  }

  decision(head: string, changes: Json): this {
    return this.#add("decision", {
      action: "let-pass",
      finding: null,
      file: null,
      head,
      actor: "user",
      name: "Ada",
      changed_by_me: null,
      reason: "The next request takes care of it.",
      ...changes,
    });
  }

  get text(): string {
    return chained(this.#lines);
  }

  /** What a reader gives: each line, with the record of a `record` line as its `content`. */
  get entries(): Json[] {
    return linesOf(this.text).map((line, index) => {
      const content = this.#contents.get(index);
      return content === undefined ? line : { ...line, content };
    });
  }
}
