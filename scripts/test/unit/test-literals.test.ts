import { describe, expect, it } from "vitest";
import { disabledTestLines, runtimeSkipLines, timeLimitLines } from "../../../packages/kernel/src/check/test-rules.ts";
import { testLiterals } from "../../test-literals.ts";

const disabled = (text: string, path = "a.test.ts"): readonly number[] => disabledTestLines(text, path, testLiterals(text, path));
const skips = (text: string): readonly number[] => runtimeSkipLines(text, testLiterals(text, "a.test.ts"));
const limits = (text: string): readonly number[] => timeLimitLines(text, testLiterals(text, "a.test.ts"));

/** Code that holds a slash, before a test on the same line. Each is a statement. */
const SLASHES = [
  "const h = 1. / 2;",
  "const h = o.in / 2;",
  "const h = o?.of / 2;",
  "const h = a !/ 2;",
  "const h = a! / 2;",
  "const h = f(x)! / 2;",
  "const h = { b: 1 }\n/ 2;",
  "o. if (x) / 2;",
  "class A { #in = 1; b = this.#in / 2; }",
  "if (x) { y(); } /it's/.test(z);",
  "if (x) { y(); } /`/.test(z);",
  "switch (x) { case 1: { y(); } /'/.test(z); }",
  "label: { y(); } /'/.test(z);",
  "type T = { a: 1 }\n/'/.test(z);",
  "const f = () => { return\n{ y(); }\n/'/.test(z); };",
  "const f = (l) => {\n  // A line with a backtick is code.\n  return /`/.test(l);\n};",
  "// Done.\nif (x) /'/.test(s);",
  "// Done.\nif (x) /`/.test(s);",
  "const b = a </`/.exec(s);",
  "const b = [/[/'`]/, /\\/`/];",
  "const s = `a ${b / 2} ' ${`c ${/`/.source}`}`;",
];

describe("check-tests reads the literals of a test file with a parser", () => {
  it("no slash, quote or backtick hides what follows it, with a second slash on the line or not", () => {
    for (const code of SLASHES) {
      const line = code.split("\n").length;
      for (const end of ["", " // b", " /* ' */", " // `"]) {
        expect(disabled(`${code} it.only("a", run);${end}`), code).toEqual([line]);
        expect(disabled(`${code}\nit.skip("a", run);${end}`), code).toEqual([line + 1]);
        expect(disabled(`${code} it("a", { todo: true }, run);${end}`), code).toEqual([line]);
        expect(skips(`${code} it("a", (ctx) => ctx.skip());${end}`), code).toEqual([line]);
        expect(limits(`${code} it("a", run, 500);${end}`), code).toEqual([line]);
      }
      expect([...disabled(code), ...skips(code), ...limits(code)], code).toEqual([]);
    }
  });

  it("the text and the slashes of a JSX element hide nothing", () => {
    for (const code of ["const h = <b>it's</b>;", "const h = <b>x</b> / 2;", "const h = <b c='`' d=\"'\">{/`/.source}`</b>;", "const h = <br/>;"]) {
      expect(disabled(`${code} it.only("a", run); // b`, "a.test.tsx"), code).toEqual([1]);
    }
    expect(disabled("const h = <b>it.only(</b>;", "a.test.tsx")).toEqual([]);
  });

  it("a modifier or an option after `it!`, `it?.` or `it.extend({…})` is seen", () => {
    const forms = [
      'it!.only("a", run);', 'it.concurrent!.skip("a", run);', 'it.extend({}).only("a", run);', 'it.extend({})!.skip("a", run);',
      'it.extend({}).concurrent.todo("a");', 'it!("a", { skip: true }, run);', 'it?.("a", { skip: true }, run);',
      'it.extend({})("a", { only: true }, run);',
    ];
    expect(forms.filter((form) => disabled(form).length !== 1)).toEqual([]);
    expect(limits('it!("a", run, 500);')).toEqual([1]);
    expect(skips('it!.skip("a", run);')).toEqual([]);
    // A `!` that opens the next line is another statement.
    expect(disabled('it("a", run)\n!("b", { skip: true });')).toEqual([]);
  });

  it("the arguments of a test are still read when a `?.` or a `!` follows its call", () => {
    expect(disabled('it("a", { skip: true }, run)?.x();')).toEqual([1]);
    expect(disabled('it("a", { skip: true }, run)!.x(1, {});')).toEqual([1]);
    for (const form of ['it("a", run, 500)?.x();', 'it("a", run, 500)!.x();', 'it("a", run, 500)?.(1);', "beforeEach(run, 500)?.x();"]) {
      expect(limits(form), form).toEqual([1]);
    }
    expect([...disabled('it("a", run)?.x(1, 2);'), ...limits('it("a", run)?.x(1, 2);')]).toEqual([]);
  });

  it("a test after a table in a template, which may hold other templates, is read", () => {
    const table = "`a\n${`x ${`y`}`}\n${1}`";
    expect(disabled(`const s = ${table};\nit.each${table}("a", { skip: true }, run);`)).toEqual([6]);
    expect(limits(`const s = ${table};\nit.each${table}("a", run, 500);`)).toEqual([6]);
  });

  it("text in a string, a template or a regex is not code, and a test in a comment is still reported", () => {
    const texts = ["[.../it.only\\(/.source];", "if (x) !/it.only\\(/.test(s);", "const s = 'it.only(';", "const s = `it.only( ${n} it.skip(`;"];
    expect(texts.filter((text) => disabled(text).length !== 0)).toEqual([]);
    expect(disabled('// it.skip("a", run);\n/* a\nit.only("b") */')).toEqual([1, 3]);
    expect(limits('// it("x", run, 60_000);')).toEqual([]);
  });

  it("a file that does not parse is refused, and one that is no code is not parsed", () => {
    expect(() => testLiterals("const s = 'open", "a.test.ts")).toThrow();
    expect(testLiterals("it's", "a.md")).toBeUndefined();
  });
});
