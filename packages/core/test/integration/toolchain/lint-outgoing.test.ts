import { join } from "node:path";
import { ESLint, type Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const repoRoot = join(import.meta.dirname, "..", "..", "..", "..", "..");
const CORE_RULES = ["no-restricted-syntax", "no-restricted-globals", "@typescript-eslint/no-restricted-imports"];

const API = "packages/core/src/api/api.ts";
const SERVER = "packages/core/src/api/server.ts";
// The files whose own blocks replace the options of the others.
const DATABASE = "packages/core/src/db/database.ts";
const BOUNDARY = "packages/core/src/rules/boundary.ts";

const FETCH = 'export const answer = await fetch("https://example.invalid");\n';
const NET = 'import { connect } from "net";\nexport const open = connect;\n';
const DYNAMIC_TLS = 'export const tls = await import("node:tls");\n';
const CREATE_SERVER =
  'import { createServer } from "node:http";\nimport type { Server } from "node:http";\nexport const server: Server = createServer();\n';

// Type information is off: the linted paths need not exist, and the project service refuses a path that no file has.
const eslint = new ESLint({ cwd: repoRoot, overrideConfig: tseslint.configs.disableTypeChecked as Linter.Config });

/** The rules that report an error for `text` under `path`; a text that does not parse fails the test. */
async function errors(path: string, text: string): Promise<string[]> {
  const [result] = await eslint.lintText(text, { filePath: join(repoRoot, path) });
  if (result === undefined) throw new Error(`eslint ignores ${path}`);
  expect(result.messages.filter((message) => message.fatal === true), `${path}: ${text}`).toEqual([]);
  return result.messages.filter((message) => message.severity === 2).map((message) => message.ruleId ?? "");
}

/** The texts, with their path, that no rule of the core lint list refuses. */
async function missed(cases: readonly (readonly [path: string, text: string])[]): Promise<string[]> {
  const found: string[] = [];
  for (const [path, text] of cases) {
    if (!(await errors(path, text)).some((rule) => CORE_RULES.includes(rule))) found.push(`${path}: ${text}`);
  }
  return found;
}

describe("REQ-060/S-1 lint of outgoing requests", () => {
  it("REQ-060/S-1/AC-5 the network globals and modules are errors in every file of the core", async () => {
    const everywhere = [API, SERVER, DATABASE, BOUNDARY].flatMap((path) => [FETCH, NET, DYNAMIC_TLS].map((text) => [path, text] as const));
    const modules = ["http", "https", "http2", "net", "tls", "dgram"].flatMap((name) => [name, `node:${name}`]);
    const imports = [...modules, "undici"].flatMap((name) => [
      [API, `import * as network from "${name}";\nexport const used: unknown = network;\n`] as const,
      [API, `export const network: unknown = await import("${name}");\n`] as const,
    ]);
    expect(
      await missed([
        ...everywhere,
        ...imports,
        [API, "export const send = globalThis.fetch;\n"],
        [API, 'export const send = globalThis["fetch"];\n'],
        [API, 'export const socket = new WebSocket("wss://example.invalid");\n'],
        [API, 'export const socket = new globalThis.WebSocket("wss://example.invalid");\n'],
        [API, 'export const source = new EventSource("https://example.invalid");\n'],
        [API, 'export const source = new globalThis.EventSource("https://example.invalid");\n'],
        [API, 'export { request } from "node:https";\n'],
        [API, "export const tls: unknown = await import(`node:tls`);\n"],
        // A refusal the file already held.
        [API, 'export const value: unknown = JSON.parse("1");\n'],
      ]),
    ).toEqual([]);
  });

  it("REQ-060/S-1/AC-5 only the server file imports node:http, for createServer and types", async () => {
    expect(await errors(SERVER, CREATE_SERVER)).toEqual([]);
    expect(
      await missed([
        [API, CREATE_SERVER],
        [SERVER, 'import { request } from "node:http";\nexport const send = request;\n'],
        [SERVER, 'import { createServer, request } from "node:http";\nexport const used = [createServer, request];\n'],
        [SERVER, 'import * as http from "node:http";\nexport const send = http.request;\n'],
        [SERVER, 'import http from "node:http";\nexport const send = http.request;\n'],
        [SERVER, 'export const http: unknown = await import("node:http");\n'],
        [SERVER, 'import { createServer } from "node:https";\nexport const server = createServer();\n'],
        [SERVER, 'export const value: unknown = JSON.parse("1");\n'],
      ]),
    ).toEqual([]);
  });

  it("REQ-060/S-1/AC-5 globalThis destructured, aliased, cast or chained does not reach the network globals", async () => {
    const escapes = [
      'const { fetch } = globalThis;\nexport const answer = await fetch("https://example.invalid");\n',
      'const { WebSocket: Socket } = globalThis;\nexport const socket = new Socket("wss://example.invalid");\n',
      'const { EventSource: Source } = globalThis;\nexport const source = new Source("https://example.invalid");\n',
      'const scope = globalThis;\nexport const answer = await scope.fetch("https://example.invalid");\n',
      "export const send = (globalThis as { fetch: unknown }).fetch;\n",
      "export const send = globalThis.globalThis.fetch;\n",
    ];
    const accepted: string[] = [];
    for (const path of [API, SERVER, DATABASE, BOUNDARY]) {
      for (const text of escapes) {
        // Any rule may refuse these: the criterion asks for an error, not for a given rule.
        if ((await errors(path, text)).length === 0) accepted.push(`${path}: ${text}`);
      }
    }
    expect(accepted).toEqual([]);
  });
});
