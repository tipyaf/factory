/**
 * The words `sh` makes of a command line, for a line built of quoted words only: single quotes, double quotes and
 * backslashes are honoured; an unquoted `$`, backtick, `;`, `|`, `&`, `<`, `>`, `(`, `)` or newline throws, so a path the
 * line failed to quote is caught instead of being split or run.
 */
export function shellWords(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let index = 0;
  while (index < line.length) {
    const char = line[index] ?? "";
    if (char === " " || char === "\t") {
      if (word !== undefined) words.push(word);
      word = undefined;
      index += 1;
    } else if (char === "'") {
      const end = line.indexOf("'", index + 1);
      if (end < 0) throw new Error(`unclosed single quote in ${line}`);
      word = (word ?? "") + line.slice(index + 1, end);
      index = end + 1;
    } else if (char === '"') {
      let text = "";
      index += 1;
      while (index < line.length && line[index] !== '"') {
        const inner = line[index] ?? "";
        if (inner === "$" || inner === "`") throw new Error(`expansion inside double quotes in ${line}`);
        if (inner === "\\" && index + 1 < line.length && '"\\$`'.includes(line[index + 1] ?? "")) {
          text += line[index + 1] ?? "";
          index += 2;
        } else {
          text += inner;
          index += 1;
        }
      }
      if (index >= line.length) throw new Error(`unclosed double quote in ${line}`);
      word = (word ?? "") + text;
      index += 1;
    } else if (char === "\\") {
      word = (word ?? "") + (line[index + 1] ?? "");
      index += 2;
    } else if ("$`;|&<>()\n".includes(char)) {
      throw new Error(`unquoted ${JSON.stringify(char)} in ${line}`);
    } else {
      word = (word ?? "") + char;
      index += 1;
    }
  }
  if (word !== undefined) words.push(word);
  return words;
}
