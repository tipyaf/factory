import type { Problem } from "@factory/kernel/src/spec/read.ts";

export type Role = "user" | "maintainer";

export type InputKind =
  | "project"
  | "request"
  | "target"
  | "story"
  | "record"
  | "limit"
  | "cursor"
  | "group"
  | "agent"
  | "since"
  | "event-id";

export interface RouteInput {
  readonly name: string;
  readonly in: "path" | "query" | "header";
  readonly kind: InputKind;
  readonly required: boolean;
}

export interface Route {
  readonly name: string;
  readonly path: string;
  readonly inputs: readonly RouteInput[];
  readonly role: Role;
  readonly scope: "project" | "each";
}

export interface Caller {
  readonly everywhere: Role | null;
  /** By project key. */
  readonly roles: Readonly<Record<string, Role>>;
}

function path(name: string, kind: InputKind): RouteInput {
  return { name, in: "path", kind, required: true };
}

function query(name: string, kind: InputKind): RouteInput {
  return { name, in: "query", kind, required: false };
}

const PROJECT = path("project", "project");
const REQUEST = path("request", "request");
const RECORD = path("record", "record");
const PAGE = [query("target", "target"), query("limit", "limit"), query("before", "cursor")];
const IN_PROJECT = "/api/projects/:project";

function ofProject(name: string, rest: string, inputs: readonly RouteInput[]): Route {
  return { name, path: `${IN_PROJECT}${rest}`, inputs: [PROJECT, ...inputs], role: "user", scope: "project" };
}

function ofEach(name: string, pathname: string, inputs: readonly RouteInput[] = []): Route {
  return { name, path: pathname, inputs, role: "user", scope: "each" };
}

export const ROUTES: readonly Route[] = [
  ofEach("status", "/api/status"),
  ofEach("projects", "/api/projects"),
  ofProject("requests", "/requests", [query("limit", "limit"), query("before", "request")]),
  ofProject("request", "/requests/:request", [REQUEST]),
  ofProject("stories", "/requests/:request/stories", [REQUEST]),
  ofProject("story", "/requests/:request/stories/:story", [REQUEST, path("story", "story")]),
  ofProject("runs", "/runs", PAGE),
  ofProject("run", "/runs/:record", [RECORD]),
  ofProject("gates", "/gates", PAGE),
  ofProject("gate", "/gates/:record", [RECORD]),
  ofProject("cost", "/cost", [query("by", "group"), query("target", "target"), query("agent", "agent"), query("since", "since")]),
  ofEach("events", "/api/events", [{ name: "Last-Event-ID", in: "header", kind: "event-id", required: false }]),
];

function problem(code: string, message: string): Problem {
  return { code, message, line: 0 };
}

function isComplete(route: Partial<Route>): boolean {
  const { name, path: pathname, inputs, role, scope } = route;
  if (name === undefined || pathname === undefined || inputs === undefined || role === undefined || scope === undefined) return false;
  const parts = pathname.split("/");
  if (scope === "project" && !parts.includes(":project")) return false;
  return parts.every((part) => !part.startsWith(":") || inputs.some((input) => input.in === "path" && input.name === part.slice(1)));
}

function repeated(values: readonly (string | undefined)[]): string[] {
  const present = values.filter((value) => value !== undefined);
  return present.filter((value, index) => present.indexOf(value) !== index);
}

export function routeProblems(routes: readonly Partial<Route>[], registered: readonly string[]): Problem[] {
  const names = routes.map((route) => route.name);
  return [
    ...registered
      .filter((name) => !names.includes(name))
      .map((name) => problem("ROUTE_UNDECLARED", `No route is named ${name}.`)),
    ...routes
      .filter((route) => !isComplete(route))
      .map((route) => problem("ROUTE_INCOMPLETE", `The route ${route.name ?? route.path ?? "without a name"} is incomplete.`)),
    ...repeated(names).map((name) => problem("ROUTE_DUPLICATE", `Two routes are named ${name}.`)),
    ...repeated(routes.map((route) => route.path)).map((pathname) => problem("ROUTE_DUPLICATE", `Two routes have the path ${pathname}.`)),
  ];
}

function paramsOf(pattern: string, parts: readonly string[]): Record<string, string> | null {
  const declared = pattern.split("/");
  if (declared.length !== parts.length) return null;
  const params: [string, string][] = [];
  for (const [index, expected] of declared.entries()) {
    const part = parts[index] ?? "";
    if (expected.startsWith(":")) params.push([expected.slice(1), part]);
    else if (expected !== part) return null;
  }
  return Object.fromEntries(params);
}

export function matchRoute(routes: readonly Route[], pathname: string): { route: Route; params: Record<string, string> } | null {
  const parts = pathname.split("/");
  if (pathname.includes("%") || parts.slice(1).includes("")) return null;
  for (const route of routes) {
    const params = paramsOf(route.path, parts);
    if (params !== null) return { route, params };
  }
  return null;
}

export function localOwner(): Caller {
  return { everywhere: "maintainer", roles: {} };
}

const RANK: Readonly<Record<Role, number>> = { user: 1, maintainer: 2 };

/** The only place that decides who may see a project. */
export function authorize(caller: Caller, project: string, minimum: Role): boolean {
  const own = Object.hasOwn(caller.roles, project) ? caller.roles[project] : undefined;
  return [caller.everywhere, own].some((role) => role !== null && role !== undefined && RANK[role] >= RANK[minimum]);
}
