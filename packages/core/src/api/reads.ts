import type { CoreDatabase, Read, RecordQuery } from "../db/database.ts";
import * as answers from "../rules/answers.ts";
import type { RecordKind } from "../rules/boundary.ts";
import type { InputValue, Values } from "../rules/inputs.ts";
import { authorize, type Caller } from "../rules/routes.ts";
import type { Answer, Handler } from "./api.ts";
import type { createCopyCheck } from "./copy-check.ts";

const RETRIES = 3;

export interface ReadHandlersOptions {
  readonly database: CoreDatabase;
  readonly check: ReturnType<typeof createCopyCheck>;
}

interface Body {
  readonly data: unknown;
  readonly next?: string | null;
}

/** The views of the rows read, and the body they give; null when the resource is not there. */
type Loaded = Read<{ readonly body: (check: answers.CopyCheck) => Body | null }>;

type Load = (values: Values, caller: Caller) => Loaded | Loaded[];

function text(value: InputValue | undefined): string | null {
  return typeof value === "string" ? value : null;
}

/** A required text input: the handler gets it only when the request names it. */
function named(values: Values, name: string): string {
  return text(values[name]) ?? "";
}

function cursor(value: InputValue | undefined): RecordQuery["before"] {
  return typeof value === "object" && "at" in value ? value : null;
}

function visibleTo(caller: Caller): (project: string) => boolean {
  return (project) => authorize(caller, project, "user");
}

export function readHandlers({ database, check }: ReadHandlersOptions): ReadonlyMap<string, Handler> {
  /** Reads until the rows are those of the import the check was made for. */
  async function answer(load: () => Loaded | Loaded[]): Promise<Answer> {
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      const checked = await check.get();
      const loaded = [load()].flat();
      const problems = loaded.flatMap((read) => ("problems" in read ? read.problems : []));
      if (problems.length > 0) return { kind: "error", code: answers.readError(problems) };
      const reads = loaded.flatMap((read) => ("problems" in read ? [] : [read]));
      const last = reads.at(-1);
      if (last === undefined || reads.some(({ view }) => view.importId !== checked.importId)) continue;
      const body = last.body(checked);
      if (body === null) return { kind: "error", code: "NOT_FOUND" };
      return { kind: "json", body: { copy: answers.copyHeader(checked, last.view), ...body } };
    }
    return { kind: "error", code: "COPY_BUSY" };
  }

  function status(_values: Values, caller: Caller): Loaded {
    const view = database.copyView();
    if ("problems" in view) return view;
    return { view, body: (checked) => ({ data: answers.statusData(checked.report, visibleTo(caller)) }) };
  }

  function projects(_values: Values, caller: Caller): Loaded {
    const read = database.projectRows();
    if ("problems" in read) return read;
    return { view: read.view, body: () => ({ data: answers.projectsData(read.projects, visibleTo(caller)) }) };
  }

  function requests(values: Values): Loaded {
    const read = database.targetRows({ project: named(values, "project") });
    if ("problems" in read) return read;
    const { view, targets } = read;
    return { view, body: () => (targets === null ? null : answers.requestPage(targets, Number(values["limit"]), text(values["before"]))) };
  }

  /** The records of a request; the last read holds the body, made of all of them. */
  function ofRequest(values: Values, data: (request: string, records: answers.RequestRecords) => unknown): Loaded[] {
    const project = named(values, "project");
    const request = named(values, "request");
    const all = (kind: RecordKind) => database.recordRows({ project, kind, target: request, before: null, limit: null });
    const targets = database.targetRows({ project });
    const steps = all("steps");
    const runs = all("runs");
    if ("problems" in targets || "problems" in steps || "problems" in runs) {
      return [targets, steps, runs].flatMap((read) => ("problems" in read ? [{ problems: read.problems }] : []));
    }
    const body = (): Body | null => {
      if (targets.targets === null || steps.records === null || runs.records === null) return null;
      const found = data(request, { targets: targets.targets, steps: steps.records, runs: runs.records });
      return found === null ? null : { data: found };
    };
    return [targets, steps, runs].map(({ view }) => ({ view, body }));
  }

  function page(kind: RecordKind, view: (row: Parameters<typeof answers.runView>[0]) => unknown): Load {
    return (values) => {
      const limit = Number(values["limit"]);
      const read = database.recordRows({
        project: named(values, "project"),
        kind,
        target: text(values["target"]),
        before: cursor(values["before"]),
        limit: limit + 1,
      });
      if ("problems" in read) return read;
      const { records } = read;
      return { view: read.view, body: () => (records === null ? null : answers.recordPage(records, limit, view)) };
    };
  }

  function single(kind: RecordKind, view: (row: Parameters<typeof answers.runView>[0]) => unknown): Load {
    return (values) => {
      const read = database.recordRow({ project: named(values, "project"), kind, id: Number(values["record"]) });
      if ("problems" in read) return read;
      const { record } = read;
      return { view: read.view, body: () => (record === null ? null : { data: view(record) }) };
    };
  }

  function cost(values: Values): Loaded {
    const read = database.recordRows({ project: named(values, "project"), kind: "runs", target: null, before: null, limit: null });
    if ("problems" in read) return read;
    const { records } = read;
    const target = text(values["target"]);
    const agent = text(values["agent"]);
    const since = text(values["since"]);
    const options = {
      by: values["by"] as Parameters<typeof answers.costData>[1]["by"],
      ...(target === null ? {} : { target }),
      ...(agent === null ? {} : { agent }),
      ...(since === null ? {} : { since }),
    };
    return { view: read.view, body: () => (records === null ? null : { data: answers.costData(records, options) }) };
  }

  const loads: readonly (readonly [string, Load])[] = [
    ["status", status],
    ["projects", projects],
    ["requests", requests],
    ["request", (values) => ofRequest(values, answers.requestData)],
    ["stories", (values) => ofRequest(values, answers.storiesData)],
    ["story", (values) => ofRequest(values, (request, records) => answers.storyData(request, named(values, "story"), records))],
    ["runs", page("runs", answers.runView)],
    ["run", single("runs", answers.runView)],
    ["gates", page("gates", answers.gateView)],
    ["gate", single("gates", answers.gateView)],
    ["cost", cost],
  ];
  return new Map(loads.map(([name, load]) => [name, ({ values, caller }) => answer(() => load(values, caller))]));
}
