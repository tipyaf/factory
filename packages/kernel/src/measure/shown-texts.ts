import { stripVTControlCharacters } from "node:util";
import { findSecrets, type SecretRules } from "../check/secrets.ts";
import { oneLine, type RunOutput } from "./claude-code-output.ts";

const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
const PART = String.raw`[^\s'"\x60<>/]+`;
/** What an absolute path starts with. After a letter, a digit, a dot or a slash, a path is taken for a relative one. */
const PATH_STARTS = [
  String.raw`~[\w.-]*(?=/)`,
  String.raw`(?<![\p{L}\p{N}_.-])~[\p{L}_][\w.-]*`,
  // Two parts: a single one is a command such as `/login`. A character that ends a name, or a star, makes it a relative one.
  String.raw`(?<![\p{L}\p{N}./*@#})\]]|[\p{L}\p{N}.][-_])/+${PART}(?=/+${PART})`,
  // Even after such a character, these two folders hold the name of a person.
  String.raw`(?<=[*@#})\]])/+(?:Users|home)(?=/)`,
  // After the letters of an option, as in `-I/usr/include`; the slash is asked first, else a long word is slow.
  String.raw`(?=/)(?<=(?<![\p{L}\p{N}_.-])-{1,2}\p{L}+)/+${PART}(?=/+${PART})`,
  // The name that Claude Code gives to the folder of a project.
  String.raw`(?<![\p{L}\p{N}_.-])-(?:Users|home)-`,
];
const PRIVATE_PATH = new RegExp(
  [
    String.raw`(?<web>https?://[^\s'"\x60<>,;|]+)`,
    // In quotes, a name may hold blanks.
    String.raw`(?<=(?<quote>['"\x60]))(?:~[\w.-]*/|/+${PART}/)(?:(?!\k<quote>).)+(?=\k<quote>)`,
    String.raw`(?:${PATH_STARTS.join("|")})(?:\\.|[^\s'"\x60<>])*`,
  ].join("|"),
  "gu",
);
/** A name without one of these endings may be the one of a folder, thus of a person. */
const FILE_NAME = /^[\w@+-][\w.@+-]*\.(?:[cm]?[jt]sx?|jsonl?|mdx?|ya?ml|toml|txt|log|sh|py|html|css)(?::\d+)*$/;

/** An absolute path names a person or a machine: only the name of a file is kept, and a folder is not named. */
function withoutFolders(value: string): string {
  return value.replace(PRIVATE_PATH, (path, web: string | undefined) => {
    if (web !== undefined) return web.replace(/\/(?:Users|home)\/.*/, "/<path>");
    const whole = path.replace(/(?<![),;:.\]}!?])[),;:.\]}!?]+$/, "");
    const parts = whole.split(/\/+/);
    const name = parts.at(-1) ?? "";
    return `${parts.length > 3 && FILE_NAME.test(name) ? name : "<path>"}${path.slice(whole.length)}`;
  });
}

const FRAME = new Set([" ", "|", ">"]);

/** The text on one line: without its line breaks, the frames and blanks beside them, and any character outside printable ASCII. */
function unwrapped(text: string): string {
  return text
    .split(/[\n\r\u2028\u2029]/)
    .map((row) => {
      const line = row.replace(/[\t\p{Zs}]/gu, " ").replace(/[^\x20-\x7e]/g, "");
      // Loops: a regular expression for the end of a line is quadratic.
      let [start, end] = [0, line.length];
      while (start < end && FRAME.has(line.charAt(start))) start += 1;
      while (end > start && FRAME.has(line.charAt(end - 1))) end -= 1;
      return line.slice(start, end);
    })
    .join("");
}

/** The first line of a private key, without its blanks. What follows it is not asked for. */
const KEY_HEADER = /BEGIN[A-Z0-9]{0,40}PRIVATEKEY/;

/**
 * Whether the scan finds a secret in the text: as it is, without the characters that a reader does not see, on one line, and
 * without any blank, each with or without the rest of the escape sequences. Any of them can cut a secret in two.
 */
export function holdsSecret(text: string, rules: SecretRules): boolean {
  const found = (form: string): readonly string[] => findSecrets([{ name: "reason", file: false, line: 1, text: form }], rules).map(({ detector }) => detector);
  return [text, stripVTControlCharacters(text)].some((form) => {
    const line = unwrapped(form);
    const joined = line.replaceAll(" ", "");
    if (KEY_HEADER.test(joined) || [form, form.replace(INVISIBLE, ""), line].some((item) => found(item).length > 0)) return true;
    // Without its blanks, any sentence with an `@` after an address looks like a password.
    return found(joined).some((detector) => detector !== "database-url");
  });
}

/** The text on one short line. The whole of it is scanned before it is cut, and one that holds a secret is not shown at all. */
export function shownText(text: string, rules: SecretRules): string {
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
