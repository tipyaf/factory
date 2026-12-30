// @ts-check
/** The refusals of packages/core (REQ-059, REQ-060). The patterns are relative to the root config, which spreads this list last. */

const HOST = "packages/*/test/integration/host/**";
const DATABASE = "packages/core/src/db/database.ts";
const BOUNDARY = "packages/core/src/rules/boundary.ts";
const CORE_TESTS = "packages/core/test/**";
const SERVER = "packages/core/src/api/server.ts";
const CORE_SRC = "packages/core/src/**";
const KERNEL = "packages/kernel/**";
const HELD_LOCK = "packages/kernel/src/state/held-lock.ts";

// A module name of packages/core: the package, a path below it, or a relative path into its folder.
const CORE_MODULE = "^(@factory/core|(?=\\.\\.?/)(.*/)?\\.\\./(\\./|/)*(packages/(\\./|/)*)?core)(/|$)";

const SQLITE_MESSAGE = "Only packages/core/src/db/database.ts and the kernel's lock module use node:sqlite.";
const CORE_MESSAGE = "The kernel never imports core.";
const MODULE_MESSAGE = "packages/core does not load modules through node:module.";
const YAML_MESSAGE = "Only src/rules/boundary.ts parses.";
const PARSE_MESSAGE = "Only src/rules/boundary.ts calls JSON.parse; JSON is used as JSON.stringify only.";
const SQL_MESSAGE = "SQL is a fixed text or a member named sql.";

const NETWORK_MESSAGE = "packages/core sends no request and opens no connection.";
const SERVER_MESSAGE = "Only src/api/server.ts imports node:http, for createServer and types.";
const NETWORK_GLOBALS = ["fetch", "WebSocket", "EventSource"];
// The global object is refused as a whole: a copy, a cast or a chain of it would hide the name of a network global.
const GLOBAL_OBJECT_MESSAGE = "packages/core does not use the global object, which reaches the network globals.";
const GLOBAL_OBJECTS = ["globalThis", "global"];
const NETWORK_MODULE = "^(node:)?(http|https|http2|net|tls|dgram)(/|$)|^undici(/|$)";
// In the server file, `node:http` is left to `serverHttp`.
const NOT_SERVER_HTTP = "^http(/|$)|^node:http/|^(node:)?(https|http2|net|tls|dgram)(/|$)|^undici(/|$)";

const sqliteImport = { name: "node:sqlite", message: SQLITE_MESSAGE };
const moduleImports = ["node:module", "module"].map((name) => ({ name, message: MODULE_MESSAGE }));
const yamlImport = { regex: "^yaml(/|$)", message: YAML_MESSAGE };
const coreImport = { regex: CORE_MODULE, message: CORE_MESSAGE };
const networkImport = { regex: NETWORK_MODULE, message: NETWORK_MESSAGE };
const serverNetworkImport = { regex: NOT_SERVER_HTTP, message: NETWORK_MESSAGE };
const serverHttp = { name: "node:http", allowImportNames: ["createServer"], allowTypeImports: true, message: SERVER_MESSAGE };

/** A selector of `import()` of a module whose name matches `pattern`; esquery cannot hold a bare slash. */
function dynamicImport(pattern, message) {
  const name = `/${pattern.replaceAll("/", "\\u002F")}/`;
  return [
    { selector: `ImportExpression > Literal.source[value=${name}]`, message },
    { selector: `ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=${name}]`, message },
  ];
}

/** Selectors of a text of exactly this value, quoted or in backticks. */
function text(value, message) {
  return [
    { selector: `Literal[value='${value}']`, message },
    { selector: `TemplateElement[value.cooked='${value}']`, message },
  ];
}

const sqliteCalls = [
  ...dynamicImport("^node:sqlite$", SQLITE_MESSAGE),
  { selector: "Identifier[name='getBuiltinModule']", message: SQLITE_MESSAGE },
  ...text("getBuiltinModule", SQLITE_MESSAGE),
];
const coreCalls = dynamicImport(CORE_MODULE, CORE_MESSAGE);
const loaderCalls = [
  { selector: "ImportExpression[source.type!='Literal']", message: "import() takes a text." },
  ...dynamicImport("^(node:)?module$", MODULE_MESSAGE),
];
// Every other use of JSON is refused, so that no cast, alias or computed name reaches JSON.parse.
const parseCalls = [
  {
    selector: "Identifier[name='JSON']:not(MemberExpression[computed=false][property.name='stringify'] > Identifier.object)",
    message: PARSE_MESSAGE,
  },
  ...text("JSON", PARSE_MESSAGE),
];
const yamlCalls = dynamicImport("^yaml(/|$)", YAML_MESSAGE);
const networkCalls = dynamicImport(NETWORK_MODULE, NETWORK_MESSAGE);
const FIXED_SQL = "Literal, TemplateLiteral[expressions.length=0], MemberExpression[computed=false][property.name='sql']";
const builtSql = [
  "[callee.property.name=/^(prepare|exec)$/]",
  "[callee.property.value=/^(prepare|exec)$/]",
  "[callee.property.quasis.0.value.cooked=/^(prepare|exec)$/]",
].map((callee) => ({ selector: `CallExpression${callee} > .arguments:not(${FIXED_SQL})`, message: SQL_MESSAGE }));

// A later block replaces the setting of a rule, so each block holds all that applies to its files.
function imports(files, paths, patterns = [], ignores = []) {
  return { files, ignores, rules: { "@typescript-eslint/no-restricted-imports": ["error", { paths, patterns }] } };
}

function syntax(files, selectors, ignores = []) {
  return { files, ignores: [HOST, ...ignores], rules: { "no-restricted-syntax": ["error", ...selectors] } };
}

function globals(files) {
  const refused = [
    ...NETWORK_GLOBALS.map((name) => ({ name, message: NETWORK_MESSAGE })),
    ...GLOBAL_OBJECTS.map((name) => ({ name, message: GLOBAL_OBJECT_MESSAGE })),
  ];
  return { files, rules: { "no-restricted-globals": ["error", ...refused] } };
}

export default [
  imports(["packages/**/*.ts", "scripts/**/*.ts"], [sqliteImport], [], [DATABASE, CORE_TESTS]),
  imports([KERNEL], [], [coreImport]),
  imports([`${KERNEL}/*.ts`], [sqliteImport], [coreImport]),
  imports([HELD_LOCK], [], [coreImport]),
  imports([CORE_SRC], [sqliteImport, ...moduleImports], [yamlImport, networkImport]),
  imports([SERVER], [sqliteImport, ...moduleImports, serverHttp], [yamlImport, serverNetworkImport]),
  imports([BOUNDARY], [sqliteImport, ...moduleImports], [networkImport]),
  imports([DATABASE], moduleImports, [yamlImport, networkImport]),

  globals([CORE_SRC]),

  syntax(["packages/**/*.ts"], sqliteCalls, [DATABASE, CORE_TESTS]),
  syntax([KERNEL], coreCalls),
  syntax([`${KERNEL}/*.ts`], [...sqliteCalls, ...coreCalls]),
  syntax([HELD_LOCK], [...sqliteCalls, ...coreCalls, ...builtSql]),
  syntax([CORE_SRC], [...sqliteCalls, ...loaderCalls, ...parseCalls, ...yamlCalls, ...networkCalls]),
  syntax([BOUNDARY], [...sqliteCalls, ...loaderCalls, ...networkCalls]),
  syntax([DATABASE], [...loaderCalls, ...parseCalls, ...yamlCalls, ...networkCalls, ...builtSql]),
];
