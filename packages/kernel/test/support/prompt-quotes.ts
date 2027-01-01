import { scryptSync } from "node:crypto";

/** A quotation of a prompt: its name, the code of its two lines, its text. */
export const QUOTATION = /^--- BEGIN (.*) ([0-9a-f]{32}) ---\n([^]*?)\n--- END \1 \2 ---$/gmu;

/** The code that the two lines of a quotation of `text` carry: a slow hash, since the text may hold a password that the prompt masks later. */
export function codeOf(text: string): string {
  return scryptSync(text, "factory:prompt-quotation:1", 16).toString("hex");
}

/** The prompt with `--- BEGIN <name> ---` and `--- END <name> ---` around each quotation whose code is that of its text; every other line stays as it is. */
export function withoutCodes(prompt: string): string {
  return prompt.replace(QUOTATION, (whole: string, name: string, code: string, text: string) => (code === codeOf(text) ? `--- BEGIN ${name} ---\n${text}\n--- END ${name} ---` : whole));
}
