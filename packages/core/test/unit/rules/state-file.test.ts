import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { secretFingerprint, secretRules } from "@factory/kernel/src/check/secrets.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { parseStateFile, RECORD_KINDS } from "../../../src/rules/boundary.ts";
import { scanProblems } from "../../../src/rules/copy.ts";

const MIB = 1024 * 1024;
const AT = "2026-12-23T10:00:00.000Z";
const TODAY = "2026-12-23";
const YESTERDAY = "2026-12-22";
const STEPS = "/work/one/.factory/state/steps.jsonl";
const QUESTIONS = "/work/one/.factory/state/questions.jsonl";
/** A word of every malformed line, which no message may hold. */
const MARKER = "zebra-quartz";
const HASH = `sha256:${"a1".repeat(32)}`;

interface Kept {
  readonly line: number;
  readonly text: string;
  readonly target: string | null;
}

function step(more: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ at: AT, level: "L1", target: "REQ-010/S-1", ...more });
}

function bytesOf(...lines: readonly (string | Uint8Array)[]): Buffer {
  return Buffer.concat(lines.flatMap((line) => [Buffer.from(line), Buffer.from("\n")]));
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function allowFile(secret: string, expires: string): string {
  return `format: 1\nallow:\n  - fingerprint: "${secretFingerprint(secret)}"\n    reason: a made-up value of a test\n    expires: ${expires}\n`;
}

describe("REQ-059/S-3 parseStateFile and scanProblems", () => {
  it("REQ-059/S-3/AC-2 good lines are kept byte for byte, a blank line is skipped, an answer has no target", () => {
    const records = [
      ...[{ fingerprints: { "a.test.ts": HASH } }, { tests: { fingerprint: HASH, commit: "b2".repeat(20) } }].flatMap((proof) => [
        step({ step: "red", ...proof }),
        step({ step: "review_red", ...proof }),
        step({ step: "ruling", n: 1, verdict: "accepted", reason: "the test contradicts its AC", ...proof }),
      ]),
      "",
      // Written again from its parsed value, this line would lose its spaces, its escape, its number form and a repeated key.
      `{ "at":"${AT}",  "level": "L1", "target":"REQ-010/S-2", "later_key": 1.50, "note":"caf\\u00e9 é", "note":"b" } `,
    ];
    const read = parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(...records) });
    expect(read.problems).toEqual([]);
    expect(read.lines).toEqual(
      records.flatMap((text, index) =>
        text === "" ? [] : [{ sha256: sha256(text), text, line: index + 1, at: AT, level: "L1", target: index === 7 ? "REQ-010/S-2" : "REQ-010/S-1" }],
      ),
    );

    const question = JSON.stringify({ record: "question", at: AT, level: "L1", id: "Q-1", target: "REQ-010/S-1", question: "which one?" });
    const answer = JSON.stringify({ record: "answer", at: AT, level: "L1", id: "Q-1", text: "the first" });
    const asked = parseStateFile({ kind: "questions", path: QUESTIONS, bytes: bytesOf(question, answer) });
    expect(asked.problems).toEqual([]);
    expect(asked.lines.map((line: Kept) => [line.text, line.target])).toEqual([[question, "REQ-010/S-1"], [answer, null]]);

    const start = step({ note: "" });
    const longest = step({ note: "x".repeat(MIB - Buffer.byteLength(start)) });
    expect(Buffer.byteLength(longest)).toBe(MIB);
    const limit = parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(longest) });
    expect([limit.lines.length, limit.problems.length], "a line of 1 MiB").toEqual([1, 0]);
    expect(parseStateFile({ kind: "steps", path: STEPS, bytes: new Uint8Array() })).toEqual({ lines: [], problems: [] });
  });

  it("REQ-059/S-3/AC-2 a malformed line gives its file, line and one reason, and no text of the line", () => {
    const good = step({ step: "red" });
    const asked = (more: Readonly<Record<string, unknown>>): string => JSON.stringify({ at: AT, level: "L1", target: "REQ-010/S-1", note: MARKER, ...more });
    const bad: Readonly<Record<string, readonly (string | Uint8Array)[]>> = {
      "over 1 MiB": [step({ note: `${MARKER}${"x".repeat(MIB)}` }), step({ note: `${MARKER}${"é".repeat(MIB / 2)}` })],
      "not UTF-8": [Buffer.concat([Buffer.from(`{"at":"${AT}","level":"L1","target":"REQ-010/S-1","note":"${MARKER}`), Buffer.from([0xff]), Buffer.from('"}')])],
      "not JSON": [
        `${MARKER} {`,
        `{"at":"${AT}","level":"L1","target":"REQ-010/S-1","note":"${MARKER}`,
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(step({ note: MARKER }))]),
        `${step({ note: MARKER })}\r`,
      ],
      "not an object": [`["${MARKER}"]`, `"${MARKER}"`, "null", "7"],
      at: [
        ...[MARKER, "2026-12-23T10:00:00+00:00", "2026-12-23T10:00:00", "2026-12-23T10:00:00.00Z", "2026-12-23T10:00:00.000+00:00", "2026-02-30T10:00:00.000Z", "2026-02-30T10:00:00Z", "2026-12-23T24:00:00Z", "2026-12-23", 7, null].map((at) => step({ at, note: MARKER })),
        JSON.stringify({ level: "L1", target: "REQ-010/S-1", note: MARKER }),
      ],
      level: ["", 7, null, [MARKER]].map((level) => step({ level, note: MARKER })),
      target: [...["", 7, null, [MARKER]].map((target) => step({ target, note: MARKER })), JSON.stringify({ at: AT, level: "L1", note: MARKER })],
    };
    const badQuestions: Readonly<Record<string, readonly string[]>> = {
      record: [asked({ record: MARKER }), asked({ record: 7 }), asked({})],
      target: [JSON.stringify({ record: "question", at: AT, level: "L1", note: MARKER })],
    };

    const reasons = new Map<string, Set<string>>();
    const refuse = (kind: "steps" | "questions", path: string, reason: string, line: string | Uint8Array, first: string): void => {
      const read = parseStateFile({ kind, path, bytes: bytesOf(first, line, first) });
      const named = `${kind}, ${reason}`;
      expect(read.lines.map((item: Kept) => item.line), named).toEqual([1, 3]);
      expect(read.problems.map((problem: Problem) => [problem.code, problem.path, problem.line]), named).toEqual([["RECORD_MALFORMED", path, 2]]);
      const message = read.problems.map((problem: Problem) => problem.message).join();
      expect(message, named).not.toBe("");
      expect(message, named).not.toMatch(new RegExp(`${MARKER}|REQ-010|Unexpected token|at position`));
      reasons.set(named, (reasons.get(named) ?? new Set()).add(message));
    };
    for (const [reason, lines] of Object.entries(bad)) for (const line of lines) refuse("steps", STEPS, reason, line, good);
    for (const [reason, lines] of Object.entries(badQuestions)) for (const line of lines) refuse("questions", QUESTIONS, reason, line, asked({ record: "question" }));

    // One fixed message for each reason, whatever the line; a byte order mark and a carriage return are "not JSON".
    for (const [named, messages] of reasons) expect([...messages], named).toHaveLength(1);
    const ofSteps = [...reasons].filter(([named]) => named.startsWith("steps")).flatMap(([, messages]) => [...messages]);
    expect(new Set(ofSteps).size).toBe(Object.keys(bad).length);
  });

  it("REQ-059/S-3/AC-2 a secret is named without its value, and only a pattern can be allowed, up to its last day", () => {
    const token = ["ghp", "a1B2".repeat(9)].join("_");
    const value = randomBytes(10).toString("hex");
    const { lines } = parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(step({ step: "red" }), step({ note: `see ${token}` })) });
    const scan = (allow: string | undefined, env: Readonly<Record<string, string | undefined>> = {}, scanned = lines): Problem[] =>
      scanProblems({ path: STEPS, lines: scanned, allow, env, today: TODAY });
    const places = (problems: readonly Problem[]): unknown[] => problems.map((problem) => [problem.code, problem.path, problem.line]);

    const found = scan(undefined);
    expect(places(found)).toEqual([["RECORD_SECRET", STEPS, 2]]);
    expect(found[0]?.message).toContain("github-token");
    expect(JSON.stringify(found)).not.toContain(token);
    expect(JSON.stringify(found)).not.toContain(secretFingerprint(token).slice("scrypt:".length));
    expect(scan(allowFile(token, TODAY))).toEqual([]);
    expect(scan(allowFile(token, YESTERDAY))).toEqual(found);

    // REQ-060, verify-pr-207 L-1: the copy stores these two fields decoded, so an escape must not hide a secret in them.
    const escaped = (text: string): string => text.replaceAll(token, `\\u0067${token.slice(1)}`);
    const hidden = [step({ target: token }), step({ level: token })].map(escaped);
    expect(hidden.join()).not.toContain(token);
    const decoded = scan(undefined, {}, parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(...hidden) }).lines);
    expect(places(decoded)).toEqual([["RECORD_SECRET", STEPS, 1], ["RECORD_SECRET", STEPS, 2]]);
    expect(places(scan(undefined, {}, parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(step({ target: token })) }).lines))).toHaveLength(1);

    const held = parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(step({ note: `see ${value}` })) }).lines;
    expect(scan(undefined, {}, held), "a value that is not in the environment").toEqual([]);
    for (const allow of [undefined, allowFile(value, TODAY)]) {
      const known = scan(allow, { GH_TOKEN: value }, held);
      expect(places(known)).toEqual([["RECORD_SECRET", STEPS, 1]]);
      expect(known[0]?.message).toContain("GH_TOKEN");
      expect(JSON.stringify(known)).not.toContain(value);
      expect(JSON.stringify(known)).not.toContain(secretFingerprint(value).slice("scrypt:".length));
    }

    const faulty = allowFile(token, TODAY).replace("a made-up value of a test", "too short");
    const rules = secretRules({ env: {}, allowText: faulty, today: TODAY });
    expect("problems" in rules).toBe(true);
    expect(scan(faulty)).toEqual("problems" in rules ? rules.problems : []);
  });
});

/** A record written by hand may give whole seconds (`pr_opened` of REQ-070 and REQ-072); the line is never rewritten. */
describe("REQ-066 a time in whole seconds", () => {
  it("REQ-066 reads a time in whole seconds as .000Z and keeps the text of the line", () => {
    const line = step({ at: "2026-12-23T10:00:05Z", step: "pr_opened" });
    const read = parseStateFile({ kind: "steps", path: STEPS, bytes: bytesOf(line) });
    expect(read.problems).toEqual([]);
    expect(read.lines).toEqual([{ sha256: sha256(line), text: line, line: 1, at: "2026-12-23T10:00:05.000Z", level: "L1", target: "REQ-010/S-1" }]);
  });

  it("REQ-066 reads the state files of this repository with no problem", () => {
    const folder = join(import.meta.dirname, "..", "..", "..", "..", "..", ".factory", "state");
    const names = readdirSync(folder).filter((name) => name.endsWith(".jsonl"));
    const files = RECORD_KINDS.map((kind) => ({ kind, path: join(folder, `${kind}.jsonl`) })).filter(({ path }) => existsSync(path));
    expect(files.map(({ kind }) => `${kind}.jsonl`).sort(), "a record kind of the kernel that the copy does not know").toEqual(names.sort());
    expect(names).toContain("steps.jsonl");
    expect(files.flatMap(({ kind, path }) => parseStateFile({ kind, path, bytes: readFileSync(path) }).problems)).toEqual([]);
  });
});
