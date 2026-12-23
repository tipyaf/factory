import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { authorize, localOwner, matchRoute, type Route, routeProblems, ROUTES } from "../../../src/rules/routes.ts";

interface Input {
  readonly name: string;
  readonly in: string;
  readonly kind: string;
  readonly required: boolean;
}

const NAMES = ["status", "projects", "requests", "request", "stories", "story", "runs", "run", "gates", "gate", "cost", "events"];

const TABLE: readonly (readonly [name: string, path: string, scope: string, inputs: readonly string[]])[] = [
  ["status", "/api/status", "each", []],
  ["projects", "/api/projects", "each", []],
  ["requests", "/api/projects/:project/requests", "project", ["path project:project", "query limit:limit", "query before:request"]],
  ["request", "/api/projects/:project/requests/:request", "project", ["path project:project", "path request:request"]],
  ["stories", "/api/projects/:project/requests/:request/stories", "project", ["path project:project", "path request:request"]],
  ["story", "/api/projects/:project/requests/:request/stories/:story", "project", ["path project:project", "path request:request", "path story:story"]],
  ["runs", "/api/projects/:project/runs", "project", ["path project:project", "query target:target", "query limit:limit", "query before:cursor"]],
  ["run", "/api/projects/:project/runs/:record", "project", ["path project:project", "path record:record"]],
  ["gates", "/api/projects/:project/gates", "project", ["path project:project", "query target:target", "query limit:limit", "query before:cursor"]],
  ["gate", "/api/projects/:project/gates/:record", "project", ["path project:project", "path record:record"]],
  ["cost", "/api/projects/:project/cost", "project", ["path project:project", "query by:group", "query target:target", "query agent:agent", "query since:since"]],
  ["events", "/api/events", "each", ["header Last-Event-ID:event-id"]],
];

/** A sound route that `ROUTES` does not hold. */
const EXTRA: Route = {
  name: "extra",
  path: "/api/projects/:project/extra",
  inputs: [{ name: "project", in: "path", kind: "project", required: true }],
  role: "user",
  scope: "project",
};

function without(key: keyof Route): Partial<Route> {
  return Object.fromEntries(Object.entries(EXTRA).filter(([name]) => name !== key)) as Partial<Route>;
}

/** The distinct codes of `ROUTES` with these routes added. */
function codes(added: readonly Partial<Route>[], registered: readonly string[] = NAMES): string[] {
  return [...new Set(routeProblems([...ROUTES, ...added], registered).map((problem: Problem) => problem.code))];
}

function matched(pathname: string): unknown {
  const match = matchRoute(ROUTES, pathname);
  return match === null ? null : { name: match.route.name, params: { ...match.params } };
}

describe("REQ-060/S-1 routes", () => {
  it("REQ-060/S-1/AC-1 the table is the declared one, and each defect of a table has its code", () => {
    const rows = ROUTES.map((route: Route) => ({
      row: [route.name, route.path, route.scope],
      role: route.role,
      inputs: route.inputs.map((input: Input) => `${input.in} ${input.name}:${input.kind}`).sort(),
      required: route.inputs.filter((input: Input) => input.required).map((input: Input) => input.in),
    }));
    expect(rows).toEqual(
      TABLE.map(([name, path, scope, inputs]) => ({
        row: [name, path, scope],
        role: "user",
        inputs: [...inputs].sort(),
        required: inputs.filter((input) => input.startsWith("path ")).map(() => "path"),
      })),
    );
    expect(routeProblems(ROUTES, NAMES)).toEqual([]);
    expect(codes([EXTRA])).toEqual([]);

    expect(codes([], [...NAMES, "ghost"])).toEqual(["ROUTE_UNDECLARED"]);
    for (const key of ["name", "path", "inputs", "role", "scope"] as const) expect(codes([without(key)]), key).toEqual(["ROUTE_INCOMPLETE"]);
    expect(codes([{ ...EXTRA, path: "/api/projects/:project/extra/:record" }])).toEqual(["ROUTE_INCOMPLETE"]);
    expect(codes([{ ...EXTRA, path: "/api/extra", inputs: [] }])).toEqual(["ROUTE_INCOMPLETE"]);
    expect(codes([EXTRA, { ...EXTRA, path: "/api/projects/:project/other" }])).toEqual(["ROUTE_DUPLICATE"]);
    expect(codes([EXTRA, { ...EXTRA, name: "other" }])).toEqual(["ROUTE_DUPLICATE"]);
  });

  it("REQ-060/S-1/AC-1 a path matches exactly, part by part", () => {
    expect(matched("/api/projects/alpha/runs/7")).toEqual({ name: "run", params: { project: "alpha", record: "7" } });
    expect(matched("/api/projects/alpha/runs")).toEqual({ name: "runs", params: { project: "alpha" } });
    expect(matched("/api/status")).toEqual({ name: "status", params: {} });
    const refused = [
      "/api/projects/alpha/runs/7/",
      "/api/projects//runs/7",
      "/api/projects/%61lpha/runs/7",
      "/api/projects/alpha/runs/7/more",
      "/api/projects/alpha/Runs/7",
      "//api/status",
      "/api/status/",
      "/api",
      "/",
    ];
    for (const pathname of refused) expect(matched(pathname), pathname).toBeNull();
  });

  it("REQ-060/S-1/AC-1 only a role on the project, or everywhere, lets a caller in", () => {
    expect(localOwner()).toEqual({ everywhere: "maintainer", roles: {} });
    for (const project of ["alpha", "beta"]) expect(authorize(localOwner(), project, "maintainer"), project).toBe(true);
    expect(authorize(localOwner(), "alpha", "user")).toBe(true);

    const userOfAlpha = { everywhere: null, roles: { alpha: "user" } } as const;
    expect(authorize(userOfAlpha, "alpha", "user")).toBe(true);
    expect(authorize(userOfAlpha, "alpha", "maintainer")).toBe(false);
    for (const project of ["beta", "constructor", "__proto__", "toString"]) expect(authorize(userOfAlpha, project, "user"), project).toBe(false);

    expect(authorize({ everywhere: null, roles: { alpha: "maintainer" } }, "alpha", "user")).toBe(true);
    expect(authorize({ everywhere: "user", roles: {} }, "beta", "user")).toBe(true);
    expect(authorize({ everywhere: "user", roles: {} }, "beta", "maintainer")).toBe(false);
    expect(authorize({ everywhere: null, roles: {} }, "alpha", "user")).toBe(false);
  });
});
