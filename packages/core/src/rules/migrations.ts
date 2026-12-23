import type { Problem } from "@factory/kernel/src/spec/read.ts";

export interface Migration {
  readonly number: number;
  readonly sql: string;
  readonly reviewedDrop?: string;
}

export interface Schema {
  readonly version: number;
  readonly tables: number;
}

interface Statement {
  readonly words: readonly string[];
  readonly closed: boolean;
}

// Comments and quoted texts come first: what they hold is no SQL word.
const TOKEN = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[\w$\u0080-﻾＀-￿]+|\S/g;

const TRANSACTION_WORDS = new Set(["BEGIN", "COMMIT", "END", "ROLLBACK", "SAVEPOINT", "RELEASE"]);

function isTrigger([first, second, third]: readonly string[]): boolean {
  if (first !== "CREATE") return false;
  return second === "TRIGGER" || ((second === "TEMP" || second === "TEMPORARY") && third === "TRIGGER");
}

/** The statements of a text, in upper case; a trigger is one statement with its body. */
function statementsOf(sql: string): Statement[] {
  const statements: Statement[] = [];
  let words: string[] = [];
  for (const [token] of sql.matchAll(TOKEN)) {
    if (token.startsWith("--") || token.startsWith("/*")) continue;
    // ASCII only, as SQLite reads keywords: a dotless i is no I.
    const word = token.replace(/[a-z]+/g, (letters) => letters.toUpperCase());
    // `end` may name a column: only the END that follows a statement of the body closes a trigger.
    if (word === ";" && (!isTrigger(words) || (words.at(-2) === ";" && words.at(-1) === "END"))) {
      if (words.length > 0) statements.push({ words, closed: true });
      words = [];
      continue;
    }
    words.push(word);
  }
  if (words.length > 0) statements.push({ words, closed: false });
  return statements;
}

function setsNumber(statement: Statement | undefined, number: number): boolean {
  return statement?.closed === true && statement.words.join(" ") === `PRAGMA USER_VERSION = ${String(number)}`;
}

function drops({ words }: Statement): boolean {
  const dropsTable = words.some((word, index) => word === "DROP" && words[index + 1] === "TABLE");
  return dropsTable || (words[0] === "ALTER" && words[1] === "TABLE" && words.includes("DROP"));
}

function problem(code: string, message: string): Problem {
  return { code, message, line: 1 };
}

function problemsOf({ number, sql, reviewedDrop }: Migration, expected: number): Problem[] {
  const statements = statementsOf(sql);
  const name = `migration ${String(number)}`;
  const problems: Problem[] = [];
  if (number !== expected || !setsNumber(statements.at(-1), number)) {
    problems.push(problem("MIGRATION_NUMBER", `${name} is not number ${String(expected)} or does not end by setting it`));
  }
  if ((reviewedDrop ?? "") === "" && statements.some(drops)) {
    problems.push(problem("MIGRATION_DROP", `${name} drops data without a reviewed reason`));
  }
  if (statements.some(({ words }) => TRANSACTION_WORDS.has(words[0] ?? ""))) {
    problems.push(problem("MIGRATION_TRANSACTION", `${name} opens or ends a transaction`));
  }
  return problems;
}

export function migrationProblems(migrations: readonly Migration[]): Problem[] {
  return migrations.flatMap((migration, index) => problemsOf(migration, index + 1));
}

export function latestVersion(migrations: readonly Migration[]): number {
  return migrations.at(-1)?.number ?? 0;
}

export function schemaProblems({ version, tables, expected }: Schema & { readonly expected: number }): Problem[] {
  const found = `the schema has version ${String(version)}`;
  if (version < 0 || (version === 0 && tables > 0)) return [problem("SCHEMA_FOREIGN", "the database belongs to another program")];
  if (version < expected) return [problem("SCHEMA_OUTDATED", `${found}, not ${String(expected)}: run core migrate`)];
  if (version > expected) return [problem("SCHEMA_NEWER", `${found}, newer than ${String(expected)}`)];
  return [];
}

export type MigrationStep =
  | { readonly ok: true; readonly next: Migration | undefined }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** What to do with a database in this state: an outdated schema is the one to migrate. */
export function migrationStep(schema: Schema, migrations: readonly Migration[]): MigrationStep {
  const problems = schemaProblems({ ...schema, expected: latestVersion(migrations) }).filter(({ code }) => code !== "SCHEMA_OUTDATED");
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, next: migrations.find((migration) => migration.number === schema.version + 1) };
}
