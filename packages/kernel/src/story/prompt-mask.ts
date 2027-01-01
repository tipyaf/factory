import { maskSecrets, type SecretFinding, type SecretRules } from "../check/secrets.ts";
import { neutralise, quotationCode } from "./prompts.ts";

/** A BEGIN or END line of `quote`: its kind, its name, its code. */
const QUOTATION_LINE = /^--- (BEGIN|END) (.*) ([0-9a-f]{32}) ---$/gm;

/** `shown`, the masked `text`, with the line break that `text` starts or ends with: a secret may hold it. */
function withEndBreaks(text: string, shown: string): string {
  const start = text.startsWith("\n") && !shown.startsWith("\n") ? "\n" : "";
  const end = text.endsWith("\n") && !shown.endsWith("\n") ? "\n" : "";
  return `${start}${shown}${end}`;
}

/**
 * The prompt with its secrets masked. The text of each quotation and the text between two quotations are masked alone, so that
 * no secret found across a BEGIN or END line removes it, and a quotation that held a secret gets the code of its masked text. A
 * line with this shape that opens and closes no quotation is plain text: it splits no secret. Pure.
 */
export function maskPrompt(prompt: string, rules: SecretRules): { readonly text: string; readonly findings: SecretFinding[] } {
  const findings: SecretFinding[] = [];
  let line = 1;
  const mask = (text: string): string => {
    const masked = maskSecrets(text, rules);
    for (const finding of masked.findings) findings.push({ ...finding, line: finding.line + line - 1 });
    line += text.split("\n").length - 1;
    return withEndBreaks(text, masked.text);
  };
  const lines = [...prompt.matchAll(QUOTATION_LINE)];
  let text = "";
  let done = 0;
  for (const [index, begin] of lines.entries()) {
    const [whole, kind, name = "", written = ""] = begin;
    const end = lines[index + 1];
    if (kind !== "BEGIN" || end?.[1] !== "END" || end[2] !== name || end[3] !== written) continue;
    text += mask(prompt.slice(done, begin.index));
    const shownName = mask(name);
    const body = prompt.slice(begin.index + whole.length, end.index);
    let shown = mask(body);
    let code = written;
    if (shown !== body) {
      // A secret of several lines becomes one line, which may then have the shape of a quotation line.
      const inner = neutralise(shown.slice(1, -1));
      code = quotationCode(inner);
      shown = `\n${inner}\n`;
    }
    text += `--- BEGIN ${shownName} ${code} ---${shown}--- END ${shownName} ${code} ---`;
    done = end.index + end[0].length;
  }
  return { text: text + mask(prompt.slice(done)), findings };
}
