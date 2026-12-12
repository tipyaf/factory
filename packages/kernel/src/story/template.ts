import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface Rendered {
  readonly text: string;
  readonly problems: Problem[];
}

interface Token {
  readonly kind: "text" | "value" | "open" | "not" | "close";
  readonly text: string;
  readonly line: number;
}

const MARKER = /\{\{([#^/]?)([A-Za-z0-9-]+)\}\}/g;
const KINDS: Record<string, Token["kind"]> = { "": "value", "#": "open", "^": "not", "/": "close" };

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const match of text.matchAll(MARKER)) {
    if (match.index > last) tokens.push({ kind: "text", text: text.slice(last, match.index), line: lineOf(text, last) });
    tokens.push({ kind: KINDS[match[1] ?? ""] ?? "text", text: match[2] ?? "", line: lineOf(text, match.index) });
    last = match.index + match[0].length;
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last), line: lineOf(text, last) });
  return tokens;
}

/** Renders the tokens from `start` up to the closing marker of `stop`; gives the text and the next index. */
function renderFrom(tokens: readonly Token[], start: number, stop: string | undefined, values: Readonly<Record<string, string>>, problems: Problem[]): { text: string; next: number; closed: boolean } {
  let text = "";
  let index = start;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === undefined) break;
    if (token.kind === "close" && token.text === stop) return { text, next: index + 1, closed: true };
    index += 1;
    if (token.kind === "text" || token.kind === "close") {
      text += token.kind === "text" ? token.text : `{{/${token.text}}}`;
      continue;
    }
    const known = Object.hasOwn(values, token.text);
    if (!known) problems.push(problem("TEMPLATE_UNKNOWN", `${token.text} is not a value of the template`, token.line));
    const value = known ? (values[token.text] ?? "") : "";
    if (token.kind === "value") {
      text += value;
      continue;
    }
    const inner = renderFrom(tokens, index, token.text, values, problems);
    if (!inner.closed) problems.push(problem("TEMPLATE_UNCLOSED", `the section ${token.text} has no closing marker`, token.line));
    index = inner.next;
    if (known && (value !== "") === (token.kind === "open")) text += inner.text;
  }
  return { text, next: index, closed: false };
}

/** Renders a prompt template: placeholders, sections and inverse sections; problems are values (CODE-002). Pure. */
export function renderTemplate(text: string, values: Readonly<Record<string, string>>): Rendered {
  const problems: Problem[] = [];
  return { text: renderFrom(tokenize(text), 0, undefined, values, problems).text, problems };
}
