/**
 * One automatic re-run of a CI run on main whose only failures are GitHub not giving a job a runner.
 *
 * Hosted macOS arm64 runners are often short: the job queues about 15 minutes, GitHub gives up with the annotation
 * "The job was not acquired by Runner of type hosted even after multiple attempts", the job ends `cancelled` and the
 * run `failure`, although no step ran. Run by .github/workflows/ci-infra-rerun.yml when a CI run completes on main.
 *
 * It re-runs the failed jobs only when all of these hold (`decide`):
 * - the run is on main, from a push or a schedule, concluded `failure`, and is at its first attempt;
 * - its head is still the tip of main (a superseded head is never re-run);
 * - every failed, cancelled or timed-out job carries the "not acquired" annotation (read from the API, never guessed).
 *
 * The required check of ci.yml fails when one of its parts got no runner, without the annotation of its own. It is left
 * out of that last rule only when it does not have the annotation, a part of ci.yml is among the failed jobs, and every
 * other failed job has the annotation. Re-running a part re-runs the check that needs it.
 *
 * Usage: RUN_ID=<id> GITHUB_TOKEN=<token> GITHUB_REPOSITORY=<owner/name> node scripts/ci-infra-rerun.ts [--dry-run]
 * With --dry-run it prints the decision and re-runs nothing.
 */

export const NOT_ACQUIRED = "The job was not acquired by Runner";

/** The name of the required check of ci.yml, and the start of the name of each job it needs. */
export const REQUIRED_CHECK = "Lint, typecheck, test";
export const PART_PREFIX = "Part: ";

/** Job conclusions that make a run fail. */
const FAILED = new Set(["failure", "cancelled", "timed_out"]);

export interface RunFacts {
  readonly attempt: number;
  readonly branch: string;
  readonly conclusion: string | null;
  readonly event: string;
  readonly headSha: string;
  /** The current tip of main. */
  readonly mainSha: string;
}

export interface JobFacts {
  readonly id: number;
  readonly name: string;
  readonly conclusion: string | null;
  /** The messages of the job's check-run annotations. */
  readonly annotations: readonly string[];
}

export type Decision =
  | {
      readonly rerun: true;
      readonly jobIds: readonly number[];
      readonly reason: string;
    }
  | { readonly rerun: false; readonly reason: string };

function skip(reason: string): Decision {
  return { rerun: false, reason };
}

export function decide(run: RunFacts, jobs: readonly JobFacts[]): Decision {
  if (run.branch !== "main") return skip(`branch ${run.branch} is not main`);
  if (run.event !== "push" && run.event !== "schedule")
    return skip(`event ${run.event} is not push or schedule`);
  if (run.conclusion !== "failure")
    return skip(`run concluded ${String(run.conclusion)}, not failure`);
  if (run.attempt !== 1)
    return skip(`attempt ${String(run.attempt)}: one automatic re-run only`);
  if (run.headSha !== run.mainSha)
    return skip(
      `head ${run.headSha} is no longer the tip of main (${run.mainSha})`,
    );
  const failed = jobs.filter(
    (job) => job.conclusion !== null && FAILED.has(job.conclusion),
  );
  if (failed.length === 0) return skip("no failed job");
  const stuck = (job: JobFacts): boolean =>
    job.annotations.some((message) => message.includes(NOT_ACQUIRED));
  const noted = failed.filter(stuck);
  const real = failed.filter((job) => !stuck(job));
  const requiredFollows =
    real.length === 1 &&
    real[0]?.name === REQUIRED_CHECK &&
    noted.some((job) => job.name.startsWith(PART_PREFIX));
  if (real.length > 0 && !requiredFollows)
    return skip(
      `not a runner failure: ${real.map((job) => job.name).join(", ")}`,
    );
  return {
    rerun: true,
    jobIds: noted.map((job) => job.id),
    reason: `runner not acquired: ${noted.map((job) => job.name).join(", ")}`,
  };
}

export interface Client {
  readonly get: (path: string) => Promise<unknown>;
  readonly post: (path: string) => Promise<void>;
}

export function client(repository: string, token: string): Client {
  const base = `${process.env["GITHUB_API_URL"] ?? "https://api.github.com"}/repos/${repository}`;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
  };
  const call = async (method: string, path: string): Promise<Response> => {
    const response = await fetch(base + path, { method, headers });
    if (!response.ok)
      throw new Error(
        `${method} ${path}: HTTP ${String(response.status)} ${await response.text()}`,
      );
    return response;
  };
  return {
    get: async (path) => (await call("GET", path)).json(),
    post: async (path) => {
      await call("POST", path);
    },
  };
}

interface ApiRun {
  readonly run_attempt: number;
  readonly head_branch: string;
  readonly conclusion: string | null;
  readonly event: string;
  readonly head_sha: string;
}

interface ApiJob {
  readonly id: number;
  readonly name: string;
  readonly conclusion: string | null;
}

/** Reads the run, the tip of main, the run's jobs and the annotations of its failed jobs. */
export async function collect(
  api: Client,
  runId: string,
): Promise<{ readonly run: RunFacts; readonly jobs: readonly JobFacts[] }> {
  const run = (await api.get(`/actions/runs/${runId}`)) as ApiRun;
  const main = (await api.get("/branches/main")) as {
    readonly commit: { readonly sha: string };
  };
  const { jobs } = (await api.get(
    `/actions/runs/${runId}/jobs?per_page=100`,
  )) as { readonly jobs: readonly ApiJob[] };
  const facts: JobFacts[] = [];
  for (const job of jobs) {
    const annotations =
      job.conclusion !== null && FAILED.has(job.conclusion)
        ? ((await api.get(
            `/check-runs/${String(job.id)}/annotations?per_page=100`,
          )) as readonly { readonly message: string }[])
        : [];
    facts.push({
      id: job.id,
      name: job.name,
      conclusion: job.conclusion,
      annotations: annotations.map((annotation) => annotation.message),
    });
  }
  return {
    run: {
      attempt: run.run_attempt,
      branch: run.head_branch,
      conclusion: run.conclusion,
      event: run.event,
      headSha: run.head_sha,
      mainSha: main.commit.sha,
    },
    jobs: facts,
  };
}

async function main(): Promise<void> {
  const runId = process.env["RUN_ID"] ?? "";
  const repository = process.env["GITHUB_REPOSITORY"] ?? "";
  const token = process.env["GITHUB_TOKEN"] ?? "";
  if (!/^\d+$/.test(runId) || repository === "" || token === "")
    throw new Error("RUN_ID, GITHUB_REPOSITORY and GITHUB_TOKEN are required");
  const api = client(repository, token);
  const facts = await collect(api, runId);
  const decision = decide(facts.run, facts.jobs);
  process.stdout.write(
    `run ${runId}: ${decision.rerun ? "re-run" : "no re-run"} (${decision.reason})\n`,
  );
  if (!decision.rerun || process.argv.includes("--dry-run")) return;
  // One job: re-run that job. Several: GitHub's "re-run failed jobs" (a second per-job call would hit the running attempt).
  const [only] = decision.jobIds;
  if (decision.jobIds.length === 1 && only !== undefined)
    await api.post(`/actions/jobs/${String(only)}/rerun`);
  else await api.post(`/actions/runs/${runId}/rerun-failed-jobs`);
  process.stdout.write(`run ${runId}: re-run requested\n`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });
}
