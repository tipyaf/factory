import { stripVTControlCharacters } from "node:util";
import { findSecrets, type SecretRules } from "../check/secrets.ts";
import { oneLine, type RunOutput } from "./claude-code-output.ts";

const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
/** Two parts, or one after `~`: a single one is a command such as `/login`. */
const ABSOLUTE_PATH = /(?<![\w.<:/-])(?:~(?:\/[^\s'"`:/,;()<>]+)+|(?:\/[^\s'"`:/,;()<>]+){2,})\/?/g;

/** An absolute path names a person or a machine: only the name of a file is kept, and a folder is not named. */
function withoutFolders(value: string): string {
  return value.replace(ABSOLUTE_PATH, (path) => {
    const parts = path.split("/");
    const name = parts.at(-1) ?? "";
    return parts.length > 3 && name.includes(".") ? name : "<path>";
  });
}

/**
 * Whether the scan finds a secret in the text: as it is, or once the characters that a reader does not see are out of it,
 * with or without the rest of the escape sequence that they start. Any of them can cut a secret in two.
 */
function holdsSecret(text: string, rules: SecretRules): boolean {
  const forms = [text, stripVTControlCharacters(text)].flatMap((form) => [form, form.replace(INVISIBLE, "")]);
  return findSecrets(forms.map((form) => ({ name: "reason", file: false, line: 1, text: form })), rules).length > 0;
}

/** The text on one short line. The whole of it is scanned before it is cut, and one that holds a secret is not shown at all. */
function shownText(text: string, rules: SecretRules): string {
  if (holdsSecret(text, rules)) return "[not shown: it holds a secret]";
  const visible = stripVTControlCharacters(text).replace(INVISIBLE, (character) => (/\s/.test(character) ? " " : ""));
  return oneLine(withoutFolders(visible));
}

/** The output with the texts of its reason and of its failed call as a record may show them, since a record is committed. Pure. */
export function withShownTexts(output: RunOutput, rules: SecretRules): RunOutput {
  const { reason, failedCall } = output;
  return {
    ...output,
    reason: reason === null ? null : { code: reason.code, message: shownText(reason.whole ?? reason.message, rules) },
    ...(failedCall?.reason === undefined ? {} : { failedCall: { ...failedCall, reason: shownText(failedCall.reason, rules) } }),
  };
}
