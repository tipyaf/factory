import { maskSecrets, type SecretFinding, type SecretRules } from "../check/secrets.ts";
import { neutralise, quotationCode } from "./prompts.ts";

/** A BEGIN or END line of `quote`: its kind, its name, its code. */
const QUOTATION_LINE = /^--- (BEGIN|END) (.*) ([0-9a-f]{32}) ---$/gm;

/**
 * The prompt with its secrets masked. Each text between two quotation lines is masked alone, so that no secret found across
 * such a line removes it, and a quotation that held a secret gets the code of its masked text. Pure.
 */
export function maskPrompt(prompt: string, rules: SecretRules): { readonly text: string; readonly findings: SecretFinding[] } {
  const findings: SecretFinding[] = [];
  let line = 1;
  const mask = (text: string): string => {
    const masked = maskSecrets(text, rules);
    for (const finding of masked.findings) findings.push({ ...finding, line: finding.line + line - 1 });
    line += text.split("\n").length - 1;
    return masked.text;
  };
  const lines = [...prompt.matchAll(QUOTATION_LINE)];
  let text = mask(prompt.slice(0, lines[0]?.index));
  let code: string | undefined;
  lines.forEach((found, index) => {
    const [whole, kind = "", name = "", written = ""] = found;
    const next = lines[index + 1];
    const shownName = mask(name);
    const body = prompt.slice(found.index + whole.length, next?.index);
    let shown = mask(body);
    const closing = code;
    code = undefined;
    if (shown !== body && kind === "BEGIN" && next?.[1] === "END" && next[2] === name && next[3] === written) {
      // A secret of several lines becomes one line, which may then have the shape of a quotation line.
      const inner = neutralise(shown.slice(1, -1));
      code = quotationCode(inner);
      shown = `\n${inner}\n`;
    }
    text += `--- ${kind} ${shownName} ${code ?? closing ?? written} ---${shown}`;
  });
  return { text, findings };
}
