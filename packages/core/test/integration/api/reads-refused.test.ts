import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCopyCheck } from "../../../src/api/copy-check.ts";
import { readHandlers } from "../../../src/api/reads.ts";
import type { CoreDatabase } from "../../../src/db/database.ts";
import { dataFolder, type ImportedPair, makeHome, MARKER, withDatabase } from "../../support/import-home.ts";
import { openReadApi, type ReadAnswer, type ReadApi, type ReadOptions } from "../../support/read-api.ts";
import { addRuns, gateRecord, importRecords, recordIds, runCore, runRecord } from "../../support/read-records.ts";

const ALPHA = "/api/projects/alpha";
const BETA = "/api/projects/beta";
const RUN = runRecord("REQ-010/S-2", 1);
const GATE = gateRecord("REQ-010/S-2", 2);
const BETA_RUN = runRecord("REQ-010/S-2", 3);
/** An import id that no copy of these tests reaches. */
const OTHER_IMPORT = 999;
const homes: string[] = [];
const apis: ReadApi[] = [];

async function importedCopy(): Promise<ImportedPair> {
  const home = makeHome();
  homes.push(home);
  // The status runs git in this process: it must not read the settings of the user.
  vi.stubEnv("HOME", home);
  return importRecords(home, { alpha: { runs: [RUN], gates: [GATE] }, beta: { runs: [BETA_RUN] } });
}

function openApi(home: string, options: ReadOptions = {}): ReadApi {
  const api = openReadApi({ createCopyCheck, readHandlers }, home, options);
  apis.push(api);
  return api;
}

/** The body of an error without its error id. */
function errorOf({ text }: ReadAnswer): Readonly<Record<string, unknown>> {
  const { error_id: errorId, ...rest } = JSON.parse(text) as Readonly<Record<string, unknown>>;
  expect(errorId).toMatch(/^[0-9a-f]{32}$/);
  return rest;
}

/** Every read of the database gives this problem. */
function failingReads(code: string): Partial<CoreDatabase> {
  const refused = () => ({ problems: [{ code, message: `${MARKER} a message`, line: 1 }] });
  return { copyView: refused, projectRows: refused, targetRows: refused, recordRows: refused, recordRow: refused };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const api of apis.splice(0)) api.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("REQ-060/S-2 what the read routes refuse", () => {
  it("REQ-060/S-2/AC-5 a project the caller has no role on, a project with no checkout and an unknown resource are absent", async () => {
    const { home } = await importedCopy();
    const idOf = recordIds(home);
    // What an import leaves of a project whose last checkout is gone.
    withDatabase(join(dataFolder(home), "factory.db"), (database) => {
      database.exec("INSERT INTO projects (company_id, key) VALUES ('local', 'gamma')");
    });
    const { get } = openApi(home, { caller: { everywhere: null, roles: { alpha: "user" } } });

    const status = await get("/api/status");
    expect(status.status, status.text).toBe(200);
    expect((status.body.data as { readonly checkouts: readonly { readonly project: string }[] }).checkouts.map(({ project }) => project)).toEqual(["alpha"]);
    const projects = await get("/api/projects");
    expect((projects.body.data as readonly { readonly project: string }[]).map(({ project }) => project)).toEqual(["alpha"]);
    for (const { text } of [status, projects]) expect(text).not.toContain("beta");

    const run = String(idOf(BETA_RUN));
    const absent = [
      ...["requests", "requests/REQ-010", "requests/REQ-010/stories", "requests/REQ-010/stories/S-2", "runs", `runs/${run}`, "gates", "cost"].map((rest) => `${BETA}/${rest}`),
      `${ALPHA}/runs/${run}`,
      `${ALPHA}/runs/${String(idOf(GATE))}`,
      `${ALPHA}/gates/${String(idOf(RUN))}`,
      `${ALPHA}/requests/REQ-9000`,
      `${ALPHA}/requests/REQ-9000/stories`,
      `${ALPHA}/requests/REQ-010/stories/S-9`,
    ];
    const notFound = { type: "about:blank", title: "Not Found", status: 404, code: "NOT_FOUND" };
    for (const path of absent) {
      const answer = await get(path);
      expect([answer.status, errorOf(answer)], path).toEqual([404, notFound]);
    }

    const empty = await get(`${ALPHA}/runs?before=2000-01-01T00:00:00.000Z~1`);
    expect([empty.status, empty.body.data, empty.body.next]).toEqual([200, [], null]);

    const owner = openApi(home);
    for (const rest of ["requests", "runs", "gates", "cost"]) {
      const answer = await owner.get(`/api/projects/gamma/${rest}`);
      expect([answer.status, errorOf(answer)], rest).toEqual([404, notFound]);
    }
    const all = (await owner.get("/api/projects")).body.data as readonly { readonly project: string }[];
    expect(all.map(({ project }) => project)).toEqual(["alpha", "beta"]);
  });

  it("REQ-060/S-2/AC-5 rows of another import than the check are refused, unless a new check agrees with them", async () => {
    const { home, one } = await importedCopy();
    let refusals = 0;
    const mixed = openApi(home, {
      check: (real) => ({
        get: async () => {
          refusals += 1;
          return { ...(await real.get()), importId: OTHER_IMPORT };
        },
      }),
    });
    const busy = await mixed.get("/api/projects");
    expect([busy.status, busy.headers.get("Retry-After")]).toEqual([503, "1"]);
    expect(errorOf(busy)).toMatchObject({ code: "COPY_BUSY" });
    // The first check, and three more.
    expect(refusals).toBe(4);

    const added = runRecord("REQ-010/S-2", 4);
    let checks = 0;
    const settling = openApi(home, {
      check: (real) => ({
        get: async () => {
          checks += 1;
          if (checks === 1) return { ...(await real.get()), importId: OTHER_IMPORT };
          if (checks === 2) {
            addRuns(one, [added]);
            await runCore(home, "import");
          }
          return await real.get();
        },
      }),
    });
    const answer = await settling.get(`${ALPHA}/runs`);
    expect(answer.status, answer.text).toBe(200);
    const idOf = recordIds(home);
    expect((answer.body.data as readonly { readonly record: number }[]).map(({ record }) => record)).toEqual([idOf(added), idOf(RUN)]);
    expect(answer.body.copy).toMatchObject({ state: "current" });
  });

  it("REQ-060/S-2/AC-5 a check without a report is a failed copy, and a read that fails gives its error only", async () => {
    const { home } = await importedCopy();
    const unchecked = openApi(home, { check: (real) => ({ get: async () => ({ ...(await real.get()), report: null }) }) });
    const status = await unchecked.get("/api/status");
    expect(status.status, status.text).toBe(200);
    expect(status.body.copy).toMatchObject({ state: "failed", reasons: ["CHECK_FAILED"] });
    expect(status.body.data).toBeNull();

    for (const [problem, expected, code] of [["DATABASE_BUSY", 503, "COPY_BUSY"], ["DATABASE_FAILED", 500, "INTERNAL"]] as const) {
      const { get } = openApi(home, { operations: failingReads(problem) });
      for (const path of ["/api/projects", `${ALPHA}/requests`, `${ALPHA}/runs`]) {
        const answer = await get(path);
        expect(answer.status, `${problem} ${path}`).toBe(expected);
        expect(errorOf(answer), `${problem} ${path}`).toMatchObject({ code });
        expect(answer.text).not.toContain(MARKER);
      }
    }
  });
});
