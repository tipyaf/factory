import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../../support/status-facts.ts";
import {
  addOrigin,
  CLONED,
  CLONED_BRANCH,
  line,
  LOCAL,
  LOCAL_BRANCH,
  MAIN_STEPS,
  MERGED,
  requestOf,
  RUNS,
  SPECIFIED,
  statusDocument,
  T_LANDED,
  T_STARTED,
  type StatusRepo,
  withStatusRepo,
  W2_LOTS,
} from "../../support/status-repo.ts";
import { fx, git, STEPS } from "../../support/story-repo.ts";
import { run, type RunResult } from "../../support/temp-workspace.ts";

const HEADER = "| Lot | Request | Session | Expected | Done | Remaining | Last activity (UTC) |";
const SEPARATOR = "|---|---|---|---|---|---|---|";

/** Whether the object `blob` is present in `dir`, asked without fetching it. */
async function hasObject(dir: string, blob: string): Promise<boolean> {
  return (await run("git", ["cat-file", "-e", blob], dir, { GIT_NO_LAZY_FETCH: "1" })).code === 0;
}

/**
 * A partial clone (`--filter=blob:none`) of a bare origin made from `repo.clone`, which allows filters and any
 * object to be fetched: it holds `fx/REQ-912/integration` as a local branch only, whose `steps.jsonl` blob is absent.
 */
async function partialClone(repo: StatusRepo): Promise<{ readonly partial: string; readonly blob: string }> {
  const origin = join(repo.parent, "partial-origin.git");
  const partial = join(repo.parent, "partial");
  await git(["clone", "-q", "--bare", repo.clone, origin], repo.parent);
  await git(["config", "uploadpack.allowFilter", "true"], origin);
  await git(["config", "uploadpack.allowAnySHA1InWant", "true"], origin);
  await git(["clone", "-q", "--filter=blob:none", `file://${origin}`, partial], repo.parent);
  await git(["branch", "-q", CLONED_BRANCH, `origin/${CLONED_BRANCH}`], partial);
  await git(["update-ref", "-d", `refs/remotes/origin/${CLONED_BRANCH}`], partial);
  const blob = await git(["rev-parse", `refs/heads/${CLONED_BRANCH}:${STEPS}`], partial);
  return { partial, blob };
}

function lines(text: string): string[] {
  return text.trimEnd().split("\n");
}

function cells(row: string): string[] {
  return row
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());
}

describe("fx status", () => {
  it("REQ-044/S-4/AC-1 computes each request from main and the local integration branches, and writes nothing", async () => {
    await withStatusRepo(async ({ root }) => {
      const result = await fx(["status", "--json"], root);

      expect(result.code).toBe(0);
      const doc = statusDocument(result.stdout);
      expect(doc.main.sha).toBe(await git(["rev-parse", "refs/heads/main"], root));
      const states = [SPECIFIED, MERGED, LOCAL, CLONED].map((id) => `${id} ${String(requestOf(doc, id)["state"])}`);
      expect(states).toEqual([`${SPECIFIED} specified`, `${MERGED} merged`, `${LOCAL} building`, `${CLONED} specified`]);
      expect(requestOf(doc, LOCAL)["sources"]).toContain(`refs/heads/${LOCAL_BRANCH}`);
      expect(await git(["status", "--porcelain"], root)).toBe("");
    });
  });

  it("REQ-044/S-4/AC-1 --clone adds the second clone's integration branch as a named source", async () => {
    await withStatusRepo(async ({ root, clone }) => {
      const result = await fx(["status", "--json", "--clone", clone], root);

      expect(result.code).toBe(0);
      const doc = statusDocument(result.stdout);
      expect(doc.main.sha).toBe(await git(["rev-parse", "refs/heads/main"], root));
      const states = [SPECIFIED, MERGED, LOCAL, CLONED].map((id) => `${id} ${String(requestOf(doc, id)["state"])}`);
      expect(states).toEqual([`${SPECIFIED} specified`, `${MERGED} merged`, `${LOCAL} building`, `${CLONED} building`]);
      expect(requestOf(doc, CLONED)["sources"]).toContain(`${clone}:refs/heads/${CLONED_BRANCH}`);
      expect(await git(["status", "--porcelain"], clone)).toBe("");
    });
  });

  it("REQ-044/S-4/AC-1 a --clone folder that is not a git repository is wrong usage", async () => {
    await withStatusRepo(async ({ root, parent }) => {
      const plain = join(parent, "plain");
      await mkdir(plain);

      const result = await fx(["status", "--json", "--clone", plain], root);

      expect(result.code).toBe(2);
      expect(result.stdout + result.stderr).toContain(plain);
    });
  });

  it("REQ-044/S-4/AC-2 prefers origin's main and prints the in-flight table and the wave's lots", async () => {
    await withStatusRepo(async (repo) => {
      const landed = line(step(T_LANDED, `${LOCAL}/S-1`, "landed")) + line(step(T_LANDED, `${LOCAL}/S-2`, "landed"));
      const originSha = await addOrigin(repo, MAIN_STEPS + landed);

      const flight = await fx(["status", "--in-flight", "--clone", repo.clone], repo.root);
      const wave = await fx(["status", "--wave", "W2"], repo.root);

      expect(flight.code).toBe(0);
      const table = lines(flight.stdout);
      const start = table.indexOf(HEADER);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(table.slice(start + 1, start + 2)).toEqual([SEPARATOR]);
      const rows = table.slice(start + 2).map(cells);
      expect(rows.map((row) => row.slice(0, 6))).toEqual([["2.4", CLONED, "-", "1", "0", `${CLONED}/S-1`]]);
      expect(wave.code).toBe(0);
      const out = lines(wave.stdout);
      expect(out[0]).toBe(`main origin/main ${originSha}`);
      expect(out.slice(1).map((text) => text.split(" ")[0])).toEqual(W2_LOTS.map(([id]) => id));
      expect(out[1]).toBe("2.1 specified 0/1 request-folder last -");
      expect(out[2]).toBe(`2.2 merged 2/2 landed-on-main last ${T_LANDED}`);
      expect(out[3]).toMatch(/^2\.3 merged 2\/2 landed-on-main last \S+$/);
      expect(out[4]).toBe("2.4 specified 0/1 request-folder last -");
    });
  });

  it("REQ-044/S-4/AC-3 a line that is not JSON on an integration branch stops the command", async () => {
    const localSteps = `${MAIN_STEPS}${line(step(T_STARTED, `${LOCAL}/S-1`, "started"))}{not json\n`;
    await withStatusRepo(
      async ({ root }) => {
        const result = await fx(["status"], root);

        expect(result.code).toBe(1);
        const output = result.stdout + result.stderr;
        expect(output).toContain("STATUS_RECORDS_INVALID");
        expect(output).toContain(LOCAL_BRANCH);
        expect(output).toContain("steps.jsonl");
        expect(output).toMatch(/\b4\b/);
      },
      { localSteps },
    );
  });

  it("REQ-044/S-4/AC-3 a line that is not JSON in a clone's runs file stops the command", async () => {
    await withStatusRepo(
      async ({ root, clone }) => {
        const result = await fx(["status", "--json", "--clone", clone], root);

        expect(result.code).toBe(1);
        const output = result.stdout + result.stderr;
        expect(output).toContain("STATUS_RECORDS_INVALID");
        expect(output).toContain(clone);
        expect(output).toContain("runs.jsonl");
      },
      { clonedFiles: { [RUNS]: "{not json\n" } },
    );
  });

  it("REQ-044/S-4/AC-1 a clone's remote-tracking integration ref is no source, and a folder inside a repository is wrong usage", async () => {
    await withStatusRepo(async (repo) => {
      interface Row {
        readonly defect: string;
        readonly prove: () => Promise<void>;
      }
      const rows: readonly Row[] = [
        {
          defect: "p2 refs/remotes/* of a clone are never a source",
          prove: async () => {
            const tracking = join(repo.parent, "tracking");
            await git(["clone", "-q", repo.clone, tracking], repo.parent);
            const refs = await git(["for-each-ref", "--format=%(refname)", "refs/heads/fx", "refs/remotes/origin/fx"], tracking);
            expect(refs).toBe(`refs/remotes/origin/${CLONED_BRANCH}`);

            const result = await fx(["status", "--json", "--clone", tracking], repo.root);

            expect(result.code).toBe(0);
            const cloned = requestOf(statusDocument(result.stdout), CLONED);
            expect(cloned["state"]).toBe("specified");
            expect(cloned["sources"]).toEqual([]);
          },
        },
        {
          defect: "p4 a plain folder inside a git repository is not the top level of a repository",
          prove: async () => {
            const sub = join(repo.root, "sub");
            await mkdir(sub);
            expect(await git(["rev-parse", "--show-toplevel"], sub)).toBe(repo.root);

            const result: RunResult = await fx(["status", "--clone", sub], repo.root);

            expect(result.code).toBe(2);
            const output = result.stdout + result.stderr;
            expect(output).toContain("--clone");
            expect(output).toContain(sub);
          },
        },
      ];
      const failures: string[] = [];
      for (const row of rows) {
        await row.prove().catch((error: unknown) => {
          failures.push(`${row.defect}: ${String(error)}`);
        });
      }
      expect(failures).toEqual([]);
    });
  });

  it("REQ-044/S-4/AC-2 a partial clone whose record blob is absent stops the command and nothing is fetched", async () => {
    await withStatusRepo(async (repo) => {
      const { partial, blob } = await partialClone(repo);
      expect(await hasObject(partial, blob)).toBe(false);

      for (const lazy of ["1", "0"]) {
        const result = await fx(["status", "--clone", partial], repo.root, { GIT_NO_LAZY_FETCH: lazy });

        expect(await hasObject(partial, blob), `GIT_NO_LAZY_FETCH=${lazy}: the blob was fetched`).toBe(false);
        expect(result.code, `GIT_NO_LAZY_FETCH=${lazy}`).toBe(1);
        const output = result.stdout + result.stderr;
        expect(output).toContain("STATUS_RECORDS_INVALID");
        expect(output).toContain(partial);
        expect(output).toContain(STEPS);
      }
    });
  });
});
