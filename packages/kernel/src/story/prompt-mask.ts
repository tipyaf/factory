import { byPosition, findingsIn, maskedText, secretMatches, type SecretFinding, type SecretMatch, type SecretRules } from "../check/secrets.ts";
import { neutralise, quotationCode } from "./prompts.ts";

/** A BEGIN or END line of `quote`: its kind, its name, its code. */
const QUOTATION_LINE = /^--- (BEGIN|END) (.*) ([0-9a-f]{32}) ---$/gm;

/** A text of the prompt that is masked: the name or the body of a quotation, or the text outside them. */
interface Part {
  readonly kind: "text" | "name" | "body";
  /** The number of its first line in the prompt. */
  readonly line: number;
  readonly text: string;
  readonly found: SecretMatch[];
}

const breaksIn = (text: string): number => text.split("\n").length - 1;

interface Quotation {
  readonly begin: Part;
  readonly body: Part;
  readonly end: Part;
  readonly code: string;
}

/** The prompt cut at its quotations. A line with the shape of a BEGIN or END line that opens and closes no quotation stays in its text. */
function cut(prompt: string): { readonly pieces: readonly (Part | Quotation)[]; readonly parts: readonly Part[] } {
  let line = 1;
  const part = (kind: Part["kind"], start: number, end: number): Part => {
    const made: Part = { kind, line, text: prompt.slice(start, end), found: [] };
    line += breaksIn(made.text);
    return made;
  };
  const pieces: (Part | Quotation)[] = [];
  const parts: Part[] = [];
  const lines = [...prompt.matchAll(QUOTATION_LINE)];
  let done = 0;
  for (const [index, first] of lines.entries()) {
    const [whole, kind, name = "", code = ""] = first;
    const last = lines[index + 1];
    if (kind !== "BEGIN" || last?.[1] !== "END" || last[2] !== name || last[3] !== code) continue;
    const before = part("text", done, first.index);
    const nameAt = first.index + "--- BEGIN ".length;
    const begin = part("name", nameAt, nameAt + name.length);
    const body = part("body", first.index + whole.length, last.index);
    const endAt = last.index + "--- END ".length;
    const end = part("name", endAt, endAt + name.length);
    pieces.push(before, { begin, body, end, code });
    parts.push(before, begin, body, end);
    done = last.index + last[0].length;
  }
  const rest = part("text", done, prompt.length);
  return { pieces: [...pieces, rest], parts: [...parts, rest] };
}

/**
 * Whether the text of a part that lies whole inside a split secret can hold some of it. Inside the `${...}` of a database URL
 * the password is between quotes, and what follows a `}` is no longer inside. All else there is code, or the name of a file.
 */
function holdsSecret(text: string, detector: string): boolean {
  return detector === "database-url" ? /["'`}]/.test(text) : text.trim() !== "";
}

/**
 * Adds to each of `parts` its share of every secret that is split over several of them, and gives one finding for each.
 * The secrets are searched in these parts put end to end, without the BEGIN and END lines between them.
 */
function addSplit(parts: readonly Part[], rules: SecretRules): SecretFinding[] {
  const text = parts.map((part) => part.text).join("");
  const findings: SecretFinding[] = [];
  for (const match of secretMatches(text, rules)) {
    const held: { readonly part: Part; readonly start: number; readonly end: number }[] = [];
    let at = 0;
    for (const part of parts) {
      const start = Math.max(match.start - at, 0);
      const end = Math.min(match.end - at, part.text.length);
      if (start < end) held.push({ part, start, end });
      at += part.text.length;
    }
    const [first] = held;
    if (first === undefined || held.length === 1) continue;
    // A key without its last line has no clear end: it would take the words of the kernel that follow the quotation.
    if (match.detector === "private-key" && !text.slice(match.start, match.end).endsWith("-----")) continue;
    for (const [index, { part, start, end }] of held.entries()) {
      const inside = index > 0 && index < held.length - 1;
      if (!inside || holdsSecret(part.text, match.detector)) part.found.push({ ...match, start, end });
    }
    const line = first.part.line + breaksIn(first.part.text.slice(0, first.start));
    findings.push(...findingsIn({ name: "text", file: false, line: 1, text }, [match]).map((finding) => ({ ...finding, line })));
  }
  return findings;
}

/** The masked text of a part, with the line break that the part starts or ends with: a secret may hold it. */
function shown({ text, found }: Part): string {
  const masked = maskedText(text, found.sort(byPosition));
  const start = text.startsWith("\n") && !masked.startsWith("\n") ? "\n" : "";
  const end = text.endsWith("\n") && !masked.endsWith("\n") ? "\n" : "";
  return `${start}${masked}${end}`;
}

function shownQuotation({ begin, body, end, code: written }: Quotation): string {
  // The same name stands in both lines: what is masked in one is masked in the other.
  const name = shown({ ...begin, found: [...begin.found, ...end.found] });
  let text = shown(body);
  let code = written;
  if (text !== body.text) {
    // A secret of several lines becomes one line, which may then have the shape of a quotation line.
    const inner = neutralise(text.slice(1, -1));
    code = quotationCode(inner);
    text = `\n${inner}\n`;
  }
  return `--- BEGIN ${name} ${code} ---${text}--- END ${name} ${code} ---`;
}

/**
 * The prompt with its secrets masked. Every BEGIN and END line of a quotation stays: a secret that is split over such lines is
 * masked on each side of them. A quotation that held a secret, or a share of one, gets the code of its masked text. Pure.
 */
export function maskPrompt(prompt: string, rules: SecretRules): { readonly text: string; readonly findings: SecretFinding[] } {
  const { pieces, parts } = cut(prompt);
  const findings: SecretFinding[] = [];
  const ends = new Set(pieces.flatMap((piece) => ("end" in piece ? [piece.end] : [])));
  for (const part of parts) {
    part.found.push(...secretMatches(part.text, rules));
    // The name in the END line is the one of the BEGIN line.
    if (!ends.has(part)) findings.push(...findingsIn({ name: "text", file: false, line: part.line, text: part.text }, part.found));
  }
  if (parts.length > 1) {
    // The quotations alone, whatever stands between them; then with the text around them; then with the names too, since a line
    // made on purpose may hold a share there.
    for (const view of [parts.filter((part) => part.kind === "body"), parts.filter((part) => part.kind !== "name"), parts]) {
      for (const split of addSplit(view, rules)) {
        if (!findings.some(({ detector, line }) => detector === split.detector && line === split.line)) findings.push(split);
      }
    }
  }
  return { text: pieces.map((piece) => ("end" in piece ? shownQuotation(piece) : shown(piece))).join(""), findings: findings.sort((a, b) => a.line - b.line) };
}
