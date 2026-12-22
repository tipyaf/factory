import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pinnedVersion } from "../packages/kernel/src/engine/claude-code-run.ts";
import { answerRefusal, differenceLines, PAGE_LIMIT_BYTES, pageChanges, readPage, updatedTable } from "../packages/kernel/src/measure/pricing-page.ts";
import { messagesReply, PROBE_PROMPT, probeArgs, probeEnv, probeVerdict, versionRefusal, type BinaryRun } from "../packages/kernel/src/measure/pricing-probe.ts";
import { loadPriceTables, parsePriceTable, pickTable, PRICING_DIR } from "../packages/kernel/src/measure/pricing.ts";

/**
 * Says when the pricing table of today is behind the official pricing page.
 *
 *   pricing-check.ts [--page <file>] [--write]
 *
 * Exits 0 when the table is up to date, 1 when a difference is left, 2 on wrong usage or a page or table that is refused.
 */

export { comparePage, readPage } from "../packages/kernel/src/measure/pricing-page.ts";

const PAGE_URL = "https://platform.claude.com/docs/en/about-claude/pricing.md";
const USAGE = "usage: pricing-check.ts [--page <file>] [--write]";
const TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 60_000;

export interface Deps {
  readonly root: string;
  /** An ISO date and time. */
  readonly now: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Receives one line, without its line end. */
  readonly out: (line: string) => void;
}

interface Args {
  readonly page: string | undefined;
  readonly write: boolean;
}

/** A refusal of the page or of a table: nothing is written. */
class Refusal extends Error {}

function parseArgs(args: readonly string[]): Args | undefined {
  let page: string | undefined;
  let write = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--write") write = true;
    else if (arg === "--page" && page === undefined) {
      index += 1;
      page = args[index];
      if (page === undefined || page.includes("://")) return undefined;
    } else return undefined;
  }
  return { page, write };
}

async function fetchPage(fetcher: Deps["fetch"]): Promise<string> {
  try {
    const response = await fetcher(PAGE_URL, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const refusal = answerRefusal(response.status, response.headers.get("content-type"));
    if (refusal !== undefined) throw new Refusal(refusal);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > PAGE_LIMIT_BYTES) throw new Refusal("the page is over 1 MB");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal("the request for the page failed");
  }
}

/** The table of today and its text; an invalid table of a month not after today is refused. */
async function tableOfToday(root: string, now: string) {
  const { tables, warnings } = await loadPriceTables(root, {
    list: (dir) => readdir(dir).catch(() => []),
    readText: (path) => readFile(path, "utf8").catch(() => undefined),
    isDirectory: async (path) => (await stat(path)).isDirectory(),
  });
  const month = now.slice(0, 7);
  const invalid = warnings.find((item) => basename(item.path ?? "", ".yaml") <= month);
  if (invalid !== undefined) throw new Refusal(`${invalid.path ?? ""} is not a valid pricing table (line ${String(invalid.line)})`);
  const table = pickTable(tables, now);
  if (table === undefined) throw new Refusal(`no pricing table for ${month} or earlier`);
  return { table, text: await readFile(join(root, PRICING_DIR, `${table.month}.yaml`), "utf8") };
}

async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.${String(process.pid)}.tmp`;
  try {
    await writeFile(temporary, text, { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** Runs the binary without a shell; never rejects. */
function runBinary(bin: string, args: readonly string[], cwd: string, env: Record<string, string>, stdin: string): Promise<BinaryRun> {
  return new Promise((done) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(bin, args, { cwd, env });
    const end = (code: number | null, timedOut: boolean): void => {
      clearTimeout(timer);
      done({ code, stdout, stderr, timedOut });
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      // A process the binary started may still hold the pipes.
      child.stdout.destroy();
      child.stderr.destroy();
      end(null, true);
    }, PROBE_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", () => {
      end(null, false);
    });
    child.on("close", (code) => {
      end(code, false);
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}

async function probeModel(model: string, deps: Deps): Promise<string> {
  let dir: string | undefined;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      const reply = messagesReply(model, /"stream"\s*:\s*true/.test(body));
      response.writeHead(200, { "content-type": reply.type });
      response.end(reply.body);
    });
  });
  try {
    dir = await mkdtemp(join(tmpdir(), "pricing-probe-"));
    await new Promise<void>((listening, failed) => {
      server.once("error", failed);
      server.listen(0, "127.0.0.1", listening);
    });
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const configDir = join(dir, "config");
    await mkdir(configDir);
    const env = probeEnv(deps.env["PATH"], dir, configDir, `http://127.0.0.1:${String(port)}`);
    const written = deps.env["FX_CLAUDE_BIN"] ?? "claude";
    const bin = written.includes("/") ? resolve(deps.root, written) : written;
    const refusal = versionRefusal(await runBinary(bin, ["--version"], dir, env, ""), await pinnedVersion());
    if (refusal !== undefined) return `not checked: ${refusal}`;
    return probeVerdict(await runBinary(bin, probeArgs(model), dir, env, `${PROBE_PROMPT}\n`));
  } catch {
    return "not checked: the probe could not be set up";
  } finally {
    server.closeAllConnections();
    server.close();
    // A folder left behind must not change the exit code.
    if (dir !== undefined) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function check({ page, write }: Args, deps: Deps): Promise<number> {
  const today = await tableOfToday(deps.root, deps.now);
  const text =
    page === undefined
      ? await fetchPage(deps.fetch)
      : await readFile(resolve(deps.root, page), "utf8").catch(() => {
          throw new Refusal("the page file cannot be read");
        });
  const read = readPage(text);
  if (read.rows === undefined) throw new Refusal(read.refusal);
  const changes = pageChanges(read.rows, today.table);
  const lines = differenceLines(changes);
  if (lines.length === 0) {
    deps.out("up to date");
    return 0;
  }
  let code = 1;
  let updated: { path: string; text: string } | undefined;
  if (write && changes.added.length + changes.changed.length > 0) {
    const month = deps.now.slice(0, 7);
    const source = page === undefined ? PAGE_URL : `local file ${basename(page)}, not fetched`;
    const next = updatedTable(today.text, changes, `Updated ${deps.now.slice(0, 10)} from ${source}`);
    const { table } = parsePriceTable(month, next);
    if (table === undefined) throw new Refusal("the updated table would not be valid");
    updated = { path: join(deps.root, PRICING_DIR, `${month}.yaml`), text: next };
    code = differenceLines(pageChanges(read.rows, table)).length === 0 ? 0 : 1;
  }
  for (const line of lines) deps.out(line);
  if (updated !== undefined) await replaceFile(updated.path, updated.text);
  for (const row of changes.added) deps.out(`PROBE ${row.model}: ${await probeModel(row.model, deps)}`);
  return code;
}

export async function run(args: readonly string[], deps: Deps): Promise<number> {
  const parsed = parseArgs(args);
  if (parsed === undefined) {
    deps.out(USAGE);
    return 2;
  }
  try {
    return await check(parsed, deps);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    deps.out(`REFUSED: ${error.message}`);
    return 2;
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await run(process.argv.slice(2), {
      root: process.cwd(),
      now: new Date().toISOString(),
      env: process.env,
      fetch,
      out: (line) => {
        console.log(line);
      },
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
