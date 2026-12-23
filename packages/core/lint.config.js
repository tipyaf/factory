// @ts-check
/** The refusals of packages/core (REQ-059). The patterns are relative to the root config, which spreads this list last. */

const HOST = "packages/*/test/integration/host/**";
const DATABASE = "packages/core/src/db/database.ts";
const BOUNDARY = "packages/core/src/rules/boundary.ts";
const CORE_TESTS = "packages/core/test/**";
const CORE_SRC = "packages/core/src/**";
const KERNEL = "packages/kernel/**";

// A module name of packages/core: the package, a path below it, or a relative path into its folder.
const CORE_MODULE = "^(@factory/core|(\\.\\.?/)*\\.\\./(packages/)?core)(/|$)";

const SQLITE_MESSAGE = "Only packages/core/src/db/database.ts uses node:sqlite.";
const CORE_MESSAGE = "The kernel never imports core.";
const MODULE_MESSAGE = "packages/core does not load modules through node:module.";
const YAML_MESSAGE = "Only src/rules/boundary.ts parses.";
const PARSE_MESSAGE = "Only src/rules/boundary.ts calls JSON.parse.";
const SQL_MESSAGE = "SQL is a fixed text or a member named sql.";

const sqliteImport = { name: "node:sqlite", message: SQLITE_MESSAGE };
const moduleImports = ["node:module", "module"].map((name) => ({ name, message: MODULE_MESSAGE }));
const yamlImport = { regex: "^yaml(/|$)", message: YAML_MESSAGE };
const coreImport = { regex: CORE_MODULE, message: CORE_MESSAGE };

/** A selector of `import()` of a module whose name matches `pattern`; esquery cannot hold a bare slash. */
function dynamicImport(pattern, message) {
  const name = `/${pattern.replaceAll("/", "\\u002F")}/`;
  return [
    { selector: `ImportExpression > Literal.source[value=${name}]`, message },
    { selector: `ImportExpression > TemplateLiteral.source > TemplateElement[value.cooked=${name}]`, message },
  ];
}

const sqliteCalls = [
  ...dynamicImport("^node:sqlite$", SQLITE_MESSAGE),
  { selector: "Identifier[name='getBuiltinModule']", message: SQLITE_MESSAGE },
  { selector: "MemberExpression > Literal.property[value='getBuiltinModule']", message: SQLITE_MESSAGE },
];
const coreCalls = dynamicImport(CORE_MODULE, CORE_MESSAGE);
const loaderCalls = [
  { selector: "ImportExpression[source.type!='Literal']", message: "import() takes a text." },
  ...dynamicImport("^(node:)?module$", MODULE_MESSAGE),
];
const parseCalls = [
  "MemberExpression[object.name='JSON'][property.name='parse']",
  "MemberExpression[object.name='JSON'][property.value='parse']",
  "MemberExpression[object.property.name='JSON'][property.name='parse']",
  "VariableDeclarator[init.name='JSON'] > ObjectPattern > Property[key.name='parse']",
].map((selector) => ({ selector, message: PARSE_MESSAGE }));
const builtSql = [
  "TemplateLiteral.arguments[expressions.length>0]",
  "TaggedTemplateExpression.arguments",
  "BinaryExpression.arguments",
  "CallExpression.arguments",
  "Identifier.arguments",
].map((argument) => ({
  selector: `CallExpression[callee.property.name=/^(prepare|exec)$/] > ${argument}`,
  message: SQL_MESSAGE,
}));

// A later block replaces the setting of a rule, so each block holds all that applies to its files.
function imports(files, paths, patterns = [], ignores = []) {
  return { files, ignores, rules: { "@typescript-eslint/no-restricted-imports": ["error", { paths, patterns }] } };
}

function syntax(files, selectors, ignores = []) {
  return { files, ignores: [HOST, ...ignores], rules: { "no-restricted-syntax": ["error", ...selectors] } };
}

export default [
  imports(["packages/**/*.ts", "scripts/**/*.ts"], [sqliteImport], [], [DATABASE, CORE_TESTS]),
  imports([KERNEL], [], [coreImport]),
  imports([`${KERNEL}/*.ts`], [sqliteImport], [coreImport]),
  imports([CORE_SRC], [sqliteImport, ...moduleImports], [yamlImport]),
  imports([BOUNDARY], [sqliteImport, ...moduleImports]),
  imports([DATABASE], moduleImports, [yamlImport]),

  syntax(["packages/**/*.ts"], sqliteCalls, [DATABASE, CORE_TESTS]),
  syntax([KERNEL], coreCalls),
  syntax([`${KERNEL}/*.ts`], [...sqliteCalls, ...coreCalls]),
  syntax([CORE_SRC], [...sqliteCalls, ...loaderCalls, ...parseCalls]),
  syntax([BOUNDARY], [...sqliteCalls, ...loaderCalls]),
  syntax([DATABASE], [...loaderCalls, ...parseCalls, ...builtSql]),
];
