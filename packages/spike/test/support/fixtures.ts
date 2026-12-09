import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Folder of the engine output fixtures (`test/fixtures/claude-code`). */
export const CLAUDE_CODE_FIXTURES = join(import.meta.dirname, "..", "fixtures", "claude-code");

/** The engine's result object: the last `"type": "result"` line of a fixture, parsed. */
export function engineResult(name: string): Record<string, unknown> {
  const lines = readFileSync(join(CLAUDE_CODE_FIXTURES, name), "utf8").split("\n").filter((line) => line.trim() !== "");
  const results = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((event) => event["type"] === "result");
  const result = results.at(-1);
  if (result === undefined) throw new Error(`no result event in ${name}`);
  return result;
}
