import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePriceTable } from "../../../src/measure/pricing.ts";
import { PAST_TABLE, priceTable, writeAll } from "../../support/model-tables.ts";
import { pageRow, priceCells, pricingPage } from "../../support/pricing-page.ts";
import { repoRoot, run as runCommand, type RunResult } from "../../support/temp-workspace.ts";

const SCRIPT = join(repoRoot, "scripts", "pricing-check.ts");
const PAGE_URL = "https://platform.claude.com/docs/en/about-claude/pricing.md";
const PRICING = ".factory/pricing";
const FLOW = "{ input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 }";
const PRICES = { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 };
const COMMENTS = ["# Source: a table made by a test.", "# The older one stays.", "# still used"];

/** A table with a comment at the top, between two rows and after a row whose price changes. */
const COMMENTED = [
  COMMENTS[0],
  "format: 1",
  "models:",
  `  claude-opus-5-6: ${FLOW}`,
  `  ${String(COMMENTS[1])}`,
  `  claude-opus-5-5: ${FLOW} ${String(COMMENTS[2])}`,
  `  claude-haiku-4-5: ${FLOW}`,
  "",
].join("\n");

const HAIKU = pageRow("Claude Haiku 4.5");
const CHANGED = pageRow("Claude Opus 5.5", priceCells("$3", "$5", "$8", "$0.20", "$20"));
const EQUAL_PAGE = pricingPage(pageRow("Claude Opus 5.6"), pageRow("Claude Opus 5.5"), HAIKU);
const PRICE_PAGE = pricingPage(pageRow("Claude Opus 5.6"), CHANGED, HAIKU);
const NEW_PAGE = pricingPage(pageRow("Claude Opus 5.7"), pageRow("Claude Opus 5.6"), CHANGED, HAIKU);
const ABSENT_PAGE = pricingPage(pageRow("Claude Opus 5.6"), pageRow("Claude Opus 5.5"));
/** Two rows that share one YAML node: the second is an alias of the first. */
const SHARED = ["format: 1", "models:", `  claude-opus-5-6: &same ${FLOW}`, "  claude-opus-5-5: *same", `  claude-haiku-4-5: ${FLOW}`, ""].join("\n");
const SHARED_PAGE = pricingPage(pageRow("Claude Opus 5.6", priceCells("$3", "$5", "$8", "$0.20", "$20")), pageRow("Claude Opus 5.5"), HAIKU);

/** Makes a server say it listens, for a sandbox that forbids it. */
const LISTEN = `import net from "node:net";
net.Server.prototype.listen = function (...args) {
  setImmediate(() => {
    this.emit("listening");
    const done = args.at(-1);
    if (typeof done === "function") done();
  });
  return this;
};
net.Server.prototype.address = () => ({ port: 9, address: "127.0.0.1", family: "IPv4" });
`;
/** A binary of another version that leaves in its HOME a folder that cannot be emptied. */
const KEEPER = '#!/bin/sh\nmkdir -p "$HOME/kept/in" && chmod 500 "$HOME/kept"\necho 0.0.0\n';

const PAGES = { "equal.md": EQUAL_PAGE, "new.md": NEW_PAGE, "absent.md": ABSENT_PAGE, "broken.md": EQUAL_PAGE.replace("## Model pricing", "## Prices") };

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder holding the commented table of a past month, the local pages and `files`. */
async function tableRoot(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pricing-check-")));
  dirs.push(root);
  await writeAll(root, { [PAST_TABLE]: COMMENTED, ...PAGES, ...files });
  return root;
}

/** The text of every file of the folder, by path. */
function snapshot(root: string): Record<string, string> {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(files.map((entry) => join(entry.parentPath, entry.name)).sort().map((path) => [path, readFileSync(path, "utf8")]));
}

function linesOf(text: string, start: string): string[] {
  return text.split("\n").filter((line) => line.startsWith(start));
}

/** The comment line above the table that holds `text`. */
function headerLine(table: string, text: string): string {
  const lines = table.split("\n");
  return lines.slice(0, lines.indexOf("models:")).find((line) => line.startsWith("#") && line.includes(text)) ?? "";
}

describe("the pricing check as a process", () => {
  function script(root: string, ...args: readonly string[]): Promise<RunResult> {
    return runCommand("node", [SCRIPT, ...args], root, { FX_CLAUDE_BIN: join(root, "no-such-claude") });
  }

  /** Runs the script on a new model with a temporary folder the probe cannot create, then with one it cannot remove. */
  async function probeFolderFailures(): Promise<RunResult[]> {
    const root = await tableRoot({ "listen.mjs": LISTEN, claude: KEEPER });
    const temp = join(root, "temp");
    mkdirSync(temp);
    chmodSync(join(root, "claude"), 0o755);
    const args = [SCRIPT, "--page", "new.md"];
    const notCreated = await runCommand("node", args, root, { FX_CLAUDE_BIN: join(root, "no-such-claude"), TMPDIR: join(root, "missing") });
    const notRemoved = await runCommand("node", args, root, {
      FX_CLAUDE_BIN: join(root, "claude"),
      TMPDIR: temp,
      NODE_OPTIONS: `--import ${join(root, "listen.mjs")}`,
    });
    // The folders left behind are made writable again, so that the clean-up can remove them.
    for (const name of readdirSync(temp, { recursive: true, encoding: "utf8" })) {
      if (name.endsWith("kept") && existsSync(join(temp, name))) chmodSync(join(temp, name), 0o755);
    }
    return [notCreated, notRemoved];
  }

  it("REQ-052/S-2/AC-4 exits 0, 1 or 2 and changes no file without --write", async () => {
    const root = await tableRoot();
    const before = snapshot(root);
    const equal = await script(root, "--page", "equal.md");
    const changed = await script(root, "--page", "new.md");
    const broken = await script(root, "--page", "broken.md");
    const url = await script(root, "--page", "https://example.com/x");
    expect([equal, changed, broken, url].map((result) => result.code)).toEqual([0, 1, 2, 2]);
    expect(equal.stdout.trim()).toBe("up to date");
    const lines = changed.stdout.split("\n");
    expect(lines).toContain("NEW claude-opus-5-7");
    expect(lines).toContain("PRICE claude-opus-5-5: input 4 -> 3");
    expect(linesOf(changed.stdout, "PROBE claude-opus-5-7: not checked: ")).toHaveLength(1);
    expect(linesOf(broken.stdout + broken.stderr, "REFUSED: ")).toHaveLength(1);
    expect(snapshot(root)).toEqual(before);
    const failures = await probeFolderFailures();
    expect(failures.map((result) => result.code), failures.map((result) => result.stderr).join("\n")).toEqual([1, 1]);
    for (const { stdout } of failures) expect(linesOf(stdout, "PROBE claude-opus-5-7: not checked: ")).toHaveLength(1);
  });

  it("REQ-052/S-2/AC-4 writes the table of the current month once, with its comments and every row", async () => {
    const root = await tableRoot();
    const before = snapshot(root);
    const first = await script(root, "--page", "new.md", "--write");
    const today = new Date().toISOString().slice(0, 10);
    const path = join(root, PRICING, `${today.slice(0, 7)}.yaml`);
    expect(first.code, first.stderr).toBe(0);
    const after = snapshot(root);
    const text = after[path] ?? "";
    expect(after).toEqual({ ...before, [path]: text });
    for (const comment of COMMENTS) expect(text).toContain(comment);
    expect(parsePriceTable(today.slice(0, 7), text).table?.models).toEqual({
      "claude-opus-5-7": PRICES,
      "claude-opus-5-6": PRICES,
      "claude-opus-5-5": { ...PRICES, input: 3 },
      "claude-haiku-4-5": PRICES,
    });
    expect(headerLine(text, "from local file new.md, not fetched")).toContain(today);
    expect(text).not.toContain("platform.claude.com");
    const second = await script(root, "--page", "new.md", "--write");
    expect(second.code, second.stderr).toBe(0);
    expect(snapshot(root)).toEqual(after);
    const shared = await tableRoot({ [PAST_TABLE]: SHARED, "shared.md": SHARED_PAGE });
    const changed = await script(shared, "--page", "shared.md", "--write");
    expect(changed.code, changed.stderr).toBe(0);
    const written = readFileSync(join(shared, PRICING, `${today.slice(0, 7)}.yaml`), "utf8");
    expect(parsePriceTable(today.slice(0, 7), written).table?.models).toEqual({
      "claude-opus-5-6": { ...PRICES, input: 3 },
      "claude-opus-5-5": PRICES,
      "claude-haiku-4-5": PRICES,
    });
  });

  it("REQ-052/S-2/AC-4 leaves a model the page does not list to a person", async () => {
    const root = await tableRoot();
    const before = snapshot(root);
    const result = await script(root, "--page", "absent.md", "--write");
    expect(result.code, result.stderr).toBe(1);
    expect(result.stdout.split("\n")).toContain("ABSENT claude-haiku-4-5");
    expect(snapshot(root)).toEqual(before);
  });

  it("REQ-052/S-2/AC-4 refuses an invalid table of the current month instead of using an older one", async () => {
    const month = new Date().toISOString().slice(0, 7);
    const root = await tableRoot({ [`${PRICING}/${month}.yaml`]: "format: 1\nmodels:\n  claude-opus-5-6: { input: 4 }\n" });
    const before = snapshot(root);
    const result = await script(root, "--page", "new.md", "--write");
    expect(result.code).toBe(2);
    expect(snapshot(root)).toEqual(before);
  });
});

describe("the fetch of the official page", () => {
  type Fetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

  interface Deps {
    readonly root: string;
    /** An ISO date and time. */
    readonly now: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly fetch: Fetch;
    /** Receives one line, without its line end. */
    readonly out: (line: string) => void;
  }

  interface Outcome {
    readonly code: number;
    readonly output: string;
    readonly calls: readonly { readonly url: string; readonly init: RequestInit | undefined }[];
  }

  const NOW = "2026-12-22T10:00:00.000Z";
  const TABLE = `${PRICING}/2026-12.yaml`;

  function answer(body: string, type = "text/markdown; charset=utf-8", status = 200): () => Promise<Response> {
    return () => Promise.resolve(new Response(body, { status, headers: { "content-type": type } }));
  }

  /** Runs the script in this process with a fetch that gives `reply`; no test reaches the network. */
  async function fetched(root: string, reply: () => Promise<Response>, ...args: readonly string[]): Promise<Outcome> {
    // Imported here, so that a missing script fails these tests and not the whole file.
    const { run } = (await import("../../../../../scripts/pricing-check.ts")) as unknown as {
      readonly run: (args: readonly string[], deps: Deps) => Promise<number>;
    };
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const lines: string[] = [];
    const code = await run(args, {
      root,
      now: NOW,
      env: { FX_CLAUDE_BIN: join(root, "no-such-claude") },
      fetch: (url, init) => {
        calls.push({ url: String(url), init });
        return reply();
      },
      out: (line) => {
        lines.push(line);
      },
    });
    return { code, output: lines.join("\n"), calls };
  }

  function expectGuarded(outcome: Outcome): void {
    expect(outcome.calls.map((call) => call.url)).toEqual([PAGE_URL]);
    expect(outcome.calls[0]?.init?.redirect).toBe("error");
    expect(outcome.calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  }

  it("REQ-052/S-2/AC-5 asks only the official page and reads its answer", async () => {
    const root = await tableRoot({ [TABLE]: priceTable("claude-opus-5-6", "claude-opus-5-5", "claude-haiku-4-5") });
    const outcome = await fetched(root, answer(EQUAL_PAGE));
    expectGuarded(outcome);
    expect(outcome.code).toBe(0);
    expect(outcome.output.trim()).toBe("up to date");
  });

  it("REQ-052/S-2/AC-5 refuses another type, another status, a huge body and a failed request", async () => {
    const root = await tableRoot();
    const before = snapshot(root);
    const replies: Readonly<Record<string, () => Promise<Response>>> = {
      html: answer(EQUAL_PAGE, "text/html; note=text/markdown"),
      "status 404": answer(EQUAL_PAGE, "text/markdown", 404),
      "a huge body": answer(`${EQUAL_PAGE}\n${"Some more text.\n".repeat(131_072)}`),
      "a rejection": () => Promise.reject(new TypeError("fetch failed")),
    };
    for (const [name, reply] of Object.entries(replies)) {
      const outcome = await fetched(root, reply, "--write");
      expectGuarded(outcome);
      expect(outcome.code, name).toBe(2);
      expect(linesOf(outcome.output, "REFUSED: "), name).toHaveLength(1);
    }
    expect(snapshot(root)).toEqual(before);
  });

  it("REQ-052/S-2/AC-5 writes a changed price with the page's URL and the date in the header", async () => {
    const root = await tableRoot({ [TABLE]: COMMENTED });
    const outcome = await fetched(root, answer(PRICE_PAGE), "--write");
    expectGuarded(outcome);
    expect(outcome.code).toBe(0);
    const text = readFileSync(join(root, TABLE), "utf8");
    expect(headerLine(text, PAGE_URL)).toContain("2026-12-22");
    expect(parsePriceTable("2026-12", text).table?.models["claude-opus-5-5"]).toEqual({ ...PRICES, input: 3 });
  });
});
