import { describe, expect, it } from "vitest";
import { parseInputs } from "../../../src/rules/inputs.ts";
import { type Route, ROUTES } from "../../../src/rules/routes.ts";

interface Sent {
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: readonly (readonly [name: string, value: string])[];
  readonly headers?: Readonly<Record<string, string>>;
}

const ALPHA = { project: "alpha" };
const AT = "2026-12-23T10:00:00.000Z";
const EPOCH = "0123456789abcdef0123456789abcdef";

function parse(name: string, { params = ALPHA, query = [], headers = {} }: Sent = {}): ReturnType<typeof parseInputs> {
  const route = ROUTES.find((declared: Route) => declared.name === name);
  if (route === undefined) throw new Error(`no route ${name}`);
  return parseInputs(route, params, new URLSearchParams(query.map(([key, value]) => [key, value])), new Headers(headers));
}

describe("REQ-060/S-1 inputs", () => {
  it("REQ-060/S-1/AC-2 accepted inputs give typed values, up to their limits", () => {
    const accepted: readonly (readonly [route: string, sent: Sent, values: Readonly<Record<string, unknown>>])[] = [
      ["run", { params: { project: "alpha", record: "7" } }, { project: "alpha", record: 7 }],
      ["run", { params: { project: "a".repeat(64), record: "1" } }, { project: "a".repeat(64), record: 1 }],
      ["run", { params: { project: "0-a", record: "9007199254740991" } }, { project: "0-a", record: Number.MAX_SAFE_INTEGER }],
      ["story", { params: { project: "alpha", request: "REQ-010", story: "S-12" } }, { project: "alpha", request: "REQ-010", story: "S-12" }],
      ["runs", {}, { project: "alpha", limit: 50 }],
      [
        "runs",
        { query: [["target", "REQ-010/S-1"], ["limit", "200"], ["before", `${AT}~12`]] },
        { project: "alpha", target: "REQ-010/S-1", limit: 200, before: { at: AT, id: 12 } },
      ],
      ["runs", { query: [["target", "REQ-010"], ["limit", "1"]] }, { project: "alpha", target: "REQ-010", limit: 1 }],
      ["requests", { query: [["before", "REQ-010"]] }, { project: "alpha", limit: 50, before: "REQ-010" }],
      ["cost", {}, { project: "alpha", by: "request" }],
      [
        "cost",
        { query: [["by", "effort"], ["agent", "test-author"], ["since", "2026-12-01"], ["target", "REQ-010"]] },
        { project: "alpha", by: "effort", agent: "test-author", since: "2026-12-01", target: "REQ-010" },
      ],
      ["cost", { query: [["agent", "a".repeat(40)]] }, { project: "alpha", by: "request", agent: "a".repeat(40) }],
      ["events", { params: {} }, {}],
      ["events", { params: {}, headers: { "Last-Event-ID": `${EPOCH}:0` } }, { "Last-Event-ID": { epoch: EPOCH, n: 0 } }],
      ["events", { params: {}, headers: { "Last-Event-ID": `${EPOCH}:999999999999999` } }, { "Last-Event-ID": { epoch: EPOCH, n: 999_999_999_999_999 } }],
    ];
    for (const [route, sent, values] of accepted) expect(parse(route, sent), `${route} ${JSON.stringify(sent)}`).toEqual({ ok: true, values });
    for (const by of ["request", "target", "agent", "step", "effort"]) expect(parse("cost", { query: [["by", by]] }), by).toEqual({ ok: true, values: { project: "alpha", by } });
  });

  it("REQ-060/S-1/AC-2 a value of another form or a name given twice is refused with the declared name", () => {
    const paths: readonly (readonly [input: string, values: readonly string[]])[] = [
      ["project", ["", "Alpha", "-alpha", "al.pha", "alpha\n", "a".repeat(65)]],
      ["request", ["REQ-01", "REQ-010/S-1", "req-010", "REQ-010 "]],
      ["story", ["S-0", "S-01", "s-1", "S-"]],
    ];
    const sound = { project: "alpha", request: "REQ-010", story: "S-1" };
    for (const [input, values] of paths) {
      for (const value of values) expect(parse("story", { params: { ...sound, [input]: value } }), `${input} ${value}`).toEqual({ ok: false, input });
    }
    for (const record of ["0", "-1", "1.5", "1e3", "0x10", " 7", "", "9007199254740992"]) {
      expect(parse("run", { params: { project: "alpha", record } }), `record ${record}`).toEqual({ ok: false, input: "record" });
    }
    const queries: readonly (readonly [route: string, input: string, values: readonly string[]])[] = [
      ["runs", "limit", ["0", "201", "-1", "1.5", "1e2", "", "ten"]],
      ["runs", "target", ["alpha", "REQ-010/S-0", ""]],
      ["runs", "before", [AT, `${AT}~`, `${AT}~0`, `${AT}~1~2`, "~1", "2026-12-23T10:00:00Z~1", "2026-02-30T10:00:00.000Z~1", "REQ-010"]],
      ["requests", "before", ["REQ-010/S-1", `${AT}~1`]],
      ["cost", "by", ["model", "constructor", "Request", ""]],
      ["cost", "agent", ["Agent", "1agent", "test_author", "a".repeat(41), ""]],
      ["cost", "since", ["2026-02-30", "yesterday", ""]],
    ];
    for (const [route, input, values] of queries) {
      for (const value of values) expect(parse(route, { query: [[input, value]] }), `${input} ${value}`).toEqual({ ok: false, input });
    }
    expect(parse("runs", { query: [["limit", "10"], ["limit", "10"]] })).toEqual({ ok: false, input: "limit" });
    for (const id of ["7", `${EPOCH}:`, `${EPOCH}:01`, `${EPOCH}:-1`, `${EPOCH.toUpperCase()}:1`, `${EPOCH.slice(1)}:1`, `${EPOCH}:1000000000000000`]) {
      expect(parse("events", { params: {}, headers: { "Last-Event-ID": id } }), id).toEqual({ ok: false, input: "Last-Event-ID" });
    }
  });

  it("REQ-060/S-1/AC-2 an unknown query name is refused without its name, and an unknown header is not read", () => {
    for (const name of ["zebra", "Limit", "constructor", "__proto__", ""]) {
      expect(parse("runs", { query: [["limit", "10"], [name, "1"]] }), name).toEqual({ ok: false, input: null });
    }
    // `runs` declares no header: not even one that another route declares is read.
    expect(parse("runs", { headers: { "X-Zebra": "1", "Last-Event-ID": "zebra" } })).toEqual({ ok: true, values: { project: "alpha", limit: 50 } });
  });
});
