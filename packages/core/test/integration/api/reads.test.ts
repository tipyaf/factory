import { rmSync } from "node:fs";
import { buildReport } from "@factory/kernel/src/measure/report.ts";
import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCopyCheck } from "../../../src/api/copy-check.ts";
import { readHandlers } from "../../../src/api/reads.ts";
import { git, importsOf, makeHome, MARKER, rowsOf } from "../../support/import-home.ts";
import { NOW, openReadApi, type ReadApi } from "../../support/read-api.ts";
import { addRuns, at, gateRecord, importRecords, recordIds, runRecord, type StateRecord, stepRecord } from "../../support/read-records.ts";

const ALPHA = "/api/projects/alpha";
const BETA = "/api/projects/beta";
const homes: string[] = [];
const apis: ReadApi[] = [];

function newHome(): string {
  const home = makeHome();
  homes.push(home);
  // The status runs git in this process: it must not read the settings of the user.
  vi.stubEnv("HOME", home);
  return home;
}

function openApi(home: string): ReadApi {
  const api = openReadApi({ createCopyCheck, readHandlers }, home);
  apis.push(api);
  return api;
}

/** The `copy` of a body when the sources are those of the last import. */
function currentCopy(home: string): Readonly<Record<string, unknown>> {
  const epoch = rowsOf(home, "SELECT epoch FROM copy")[0]?.["epoch"];
  return { state: "current", reasons: [], epoch, last_import_at: importsOf(home).at(-1)?.["at"], checked_at: NOW };
}

function mainOf(checkout: string): string {
  return git(checkout, "rev-parse", "refs/remotes/origin/main");
}

/** The view of a run whose fields can all be read. */
function runDetail(run: RunRecord): Readonly<Record<string, unknown>> {
  const { run_id, step, agent, attempt, engine_version, requested_model, effort, tokens, duration_ms, turns, cost_computed, cost_reported, status } = run;
  const reason_code = run.reason?.code ?? null;
  return { run_id, step, agent, attempt, engine_version, requested_model, effort, tokens, duration_ms, turns, cost_computed, cost_reported, status, reason_code };
}

/** Newest first, by time then by id. */
function newestFirst<T extends { readonly at: string; readonly record: number }>(views: readonly T[]): T[] {
  return [...views].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.record - a.record);
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const api of apis.splice(0)) api.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-060/S-2 the read routes", () => {
  it("REQ-060/S-2/AC-3 status, projects, requests and stories are served with the state of the copy", async () => {
    const home = newHome();
    const [landed, restarted] = ["REQ-010/S-2", "REQ-010/S-10"];
    const verified = "run-20261220T100300000Z-0001";
    const steps = {
      started: stepRecord(landed, 1, "started"),
      refused: stepRecord(landed, 2, "red_refused", { attempt: 1 }),
      verify: stepRecord(landed, 3, "verify", { run_id: verified, stage: "build", result: "pass" }),
      landed: stepRecord(landed, 4, "landed"),
      before: stepRecord(restarted, 5, "started"),
      red: stepRecord(restarted, 6, "red"),
      restart: stepRecord(restarted, 7, "restarted"),
      again: stepRecord(restarted, 8, "started"),
      unreadable: stepRecord(restarted, 9, `${MARKER} no word`),
      checked: stepRecord("REQ-010", 10, "request_checked", { result: "pass" }),
    };
    const landedRuns = [runRecord(landed, 2, { step: "red", agent: "test-author" }), runRecord(landed, 3)];
    const runs = [...landedRuns, runRecord(restarted, 6, { cost_computed: null }), runRecord("REQ-010", 10, { step: "verify", agent: "verifier" })];
    // The steps are in the file in another order than their times.
    const alpha = { steps: Object.values(steps).reverse(), runs, gates: [gateRecord(landed, 4)] };
    const beta = { steps: [stepRecord("REQ-9000/S-1", 1, "started"), stepRecord("REQ-10000", 2, "design_written")], runs: [runRecord("REQ-9000", 3)] };
    const { one, two } = await importRecords(home, { alpha, beta });
    const idOf = recordIds(home);
    const { get, pages, texts } = openApi(home);
    const copy = currentCopy(home);

    const status = await get("/api/status");
    expect(status.status, status.text).toBe(200);
    expect(status.body).toEqual({
      copy,
      data: {
        last_import: { at: copy["last_import_at"], result: "done", code: null },
        checkouts: [
          { project: "alpha", imported_commit: mainOf(one), current_commit: mainOf(one) },
          { project: "beta", imported_commit: mainOf(two), current_commit: mainOf(two) },
        ],
      },
    });
    expect((await get("/api/projects")).body).toEqual({
      copy,
      data: [
        { project: "alpha", records: 15, last_at: at(10) },
        { project: "beta", records: 3, last_at: at(3) },
      ],
    });

    const request = { request: "REQ-010", first_at: at(1), last_at: at(10), records: 15, stories: 2 };
    expect((await get(`${ALPHA}/requests`)).body).toEqual({ copy, data: [request], next: null });
    const listed = (await pages(`${BETA}/requests?limit=1`)).map((page) => page.map((item) => (item as { readonly request: string }).request));
    expect(listed).toEqual([["REQ-10000"], ["REQ-9000"]]);

    const [build, gates] = buildReport(runs, { by: "request", target: "REQ-010" }).groups;
    expect([build?.key, gates?.key]).toEqual(["REQ-010", "REQ-010 gates"]);
    expect((await get(`${ALPHA}/requests/REQ-010`)).body).toEqual({ copy, data: { ...request, cost: { build, gates, left_out: 0 } } });

    const landedView = {
      request: "REQ-010",
      story: "S-2",
      first_at: at(1),
      last_at: at(4),
      records: 7,
      landed_at: at(4),
      last_step: { step: "landed", at: at(4) },
      left_out: 0,
    };
    const restartedView = {
      request: "REQ-010",
      story: "S-10",
      first_at: at(5),
      last_at: at(9),
      records: 6,
      landed_at: null,
      last_step: { step: "started", at: at(8) },
      left_out: 1,
    };
    expect((await get(`${ALPHA}/requests/REQ-010/stories`)).body).toEqual({ copy, data: [landedView, restartedView] });

    const stepView = (step: string, record: StateRecord, fields: Readonly<Record<string, unknown>> = {}) => {
      const none = { kind: null, stage: null, result: null, verdict: null, n: null, attempt: null, run_id: null };
      return { record: idOf(record), at: record.at, on_main: true, step, ...none, ...fields };
    };
    const costOf = (target: string) => buildReport(runs, { by: "target", target }).groups[0];
    expect((await get(`${ALPHA}/requests/REQ-010/stories/S-2`)).body).toEqual({
      copy,
      data: {
        ...landedView,
        steps: [
          stepView("started", steps.started),
          stepView("red_refused", steps.refused, { attempt: 1 }),
          stepView("verify", steps.verify, { run_id: verified, stage: "build", result: "pass" }),
          stepView("landed", steps.landed),
        ],
        cost: costOf(landed),
      },
    });
    expect((await get(`${ALPHA}/requests/REQ-010/stories/S-10`)).body).toEqual({
      copy,
      data: { ...restartedView, steps: [stepView("restarted", steps.restart), stepView("started", steps.again)], cost: costOf(restarted) },
    });
    const costless = await get(`${BETA}/requests/REQ-9000/stories/S-1`);
    expect(costless.body.data).toMatchObject({ story: "S-1", cost: null });

    for (const hidden of [home, MARKER]) expect(texts()).not.toContain(hidden);
  });

  it("REQ-060/S-2/AC-3 a changed source file makes the copy stale once the check is too old, and no path is given", async () => {
    const home = newHome();
    const { one } = await importRecords(home, { alpha: { runs: [runRecord("REQ-010/S-2", 1)] }, beta: { runs: [runRecord("REQ-010", 1)] } });
    const { get, clock, texts } = openApi(home);
    const copy = currentCopy(home);
    expect((await get("/api/status")).body.copy).toEqual(copy);

    addRuns(one, [runRecord("REQ-010/S-2", 2)]);
    clock.advance(5001);
    const stale = await get("/api/status");
    expect(stale.status, stale.text).toBe(200);
    expect(stale.body.copy).toEqual({ ...copy, state: "stale", reasons: ["COPY_FILE_CHANGED"], checked_at: "2026-12-23T10:00:05.001Z" });
    expect(texts()).not.toContain(home);
  });

  it("REQ-060/S-2/AC-4 runs, gates and cost are served as closed lists of fields", async () => {
    const home = newHome();
    const failed = { status: "error", attempt: 2, reason: { code: "engine_error", message: `${MARKER} a message` } } as const;
    const first = runRecord("REQ-010/S-2", 2);
    const second = runRecord("REQ-010/S-2", 3, { ...failed, agent: "test-author", step: "red" });
    const verify = runRecord("REQ-010", 4, { agent: "verifier", step: "verify" });
    const sameTime = runRecord("REQ-010/S-10", 4, { run_id: "run-20261220T100400000Z-0001", cost_computed: null });
    // JSON leaves out a key without a value.
    const unreadable = { ...runRecord("REQ-010/S-2", 5), tokens: undefined };
    const factory = runRecord("factory", 6);
    // A request whose number only starts like the one asked.
    const other = runRecord("REQ-0100/S-1", 7);
    const local = runRecord("REQ-010/S-2", 8);
    const refusedGate = gateRecord("REQ-010", 2, {
      stage: "specs",
      result: "fail",
      problems: [{ path: MARKER, line: 1, code: "AC_MISSING", message: `${MARKER} a message` }],
      verifier: { run_id: verify.run_id, items: [{ id: "english", verdict: "refuse", reason: `${MARKER} a reason` }] },
    });
    const passedGate = gateRecord("REQ-010/S-2", 3, { overridden: true });
    const otherGate = gateRecord("REQ-0100/S-1", 4);
    const alpha = { runs: [first, second, verify, sameTime, unreadable, factory, other], gates: [refusedGate, passedGate, otherGate] };
    await importRecords(home, { alpha, beta: { runs: [runRecord("REQ-010/S-2", 9)] }, uncommitted: [local] });
    const idOf = recordIds(home);
    const { get, pages, texts } = openApi(home);
    const copy = currentCopy(home);

    const runView = (run: RunRecord, request: string, story: string | null, on_main = true) => {
      return { record: idOf(run), request, story, at: run.at, on_main, detail: runDetail(run) };
    };
    const ofRequest = newestFirst([
      runView(first, "REQ-010", "S-2"),
      runView(second, "REQ-010", "S-2"),
      runView(verify, "REQ-010", null),
      runView(sameTime, "REQ-010", "S-10"),
      { record: idOf(unreadable), request: "REQ-010", story: "S-2", at: unreadable.at, on_main: true, detail: null },
      runView(local, "REQ-010", "S-2", false),
    ]);
    const listed = await get(`${ALPHA}/runs?target=REQ-010`);
    expect(listed.status, listed.text).toBe(200);
    expect(listed.body).toEqual({ copy, data: ofRequest, next: null });
    expect(await pages(`${ALPHA}/runs?target=REQ-010&limit=2`)).toEqual([ofRequest.slice(0, 2), ofRequest.slice(2, 4), ofRequest.slice(4)]);
    const cut = await get(`${ALPHA}/runs?target=REQ-010&limit=3`);
    expect(cut.body.next).toBe(`${String(ofRequest[2]?.at)}~${String(ofRequest[2]?.record)}`);
    const every = (await get(`${ALPHA}/runs`)).body.data as readonly { readonly record: number }[];
    expect(every.map(({ record }) => record)).toEqual(newestFirst([...alpha.runs, local].map((run) => ({ at: run.at, record: idOf(run) }))).map(({ record }) => record));

    expect((await get(`${ALPHA}/runs/${String(idOf(second))}`)).body).toEqual({ copy, data: runView(second, "REQ-010", "S-2") });
    expect((await get(`${ALPHA}/runs/${String(idOf(unreadable))}`)).body.data).toMatchObject({ detail: null });
    expect((await get(`${ALPHA}/runs/${String(idOf(factory))}`)).body.data).toMatchObject({ record: idOf(factory), request: null, story: null });

    const refusedView = {
      record: idOf(refusedGate),
      request: "REQ-010",
      story: null,
      at: at(2),
      on_main: true,
      detail: { stage: "specs", result: "fail", overridden: false, problem_codes: ["AC_MISSING"], verifier: [{ id: "english", verdict: "refuse" }] },
    };
    const passedView = {
      record: idOf(passedGate),
      request: "REQ-010",
      story: "S-2",
      at: at(3),
      on_main: true,
      detail: { stage: "build", result: "pass", overridden: true, problem_codes: [], verifier: null },
    };
    expect((await get(`${ALPHA}/gates?target=REQ-010`)).body).toEqual({ copy, data: [passedView, refusedView], next: null });
    expect((await get(`${ALPHA}/gates/${String(idOf(refusedGate))}`)).body).toEqual({ copy, data: refusedView });

    const readable = [first, second, verify, sameTime, other, local];
    const costs = [
      ["", { by: "request" }],
      [`?by=agent&since=${at(4)}`, { by: "agent", since: at(4) }],
      ["?by=target&target=REQ-010&agent=developer", { by: "target", target: "REQ-010", agent: "developer" }],
    ] as const;
    for (const [query, options] of costs) {
      const { groups } = buildReport(readable, options);
      expect(groups.length, query).toBeGreaterThan(0);
      const target = "target" in options ? options.target : null;
      expect((await get(`${ALPHA}/cost${query}`)).body, query).toEqual({ copy, data: { by: options.by, target, groups, left_out: 2 } });
    }

    for (const hidden of [MARKER, "raw_ref", "unknown_key", home]) expect(texts()).not.toContain(hidden);
  });
});
