import { describe, expect, it } from "vitest";
import { decide, NOT_ACQUIRED, type JobFacts, type RunFacts } from "../../ci-infra-rerun.ts";

// Annotation texts copied from real runs: main run 49672748567 (f2c186e, macOS job 2026-12-15) and pull request
// run 49673714110 (a real test failure).
const NOT_ACQUIRED_MESSAGE = "The job was not acquired by Runner of type hosted even after multiple attempts";
const CAPACITY_NOTICE = "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.";
const REAL_FAILURE = "Process completed with exit code 1.";

const SHA = "f2c186e8b7bf9844ca1e277fb8e3143178460ec0";
const run: RunFacts = { attempt: 1, branch: "main", conclusion: "failure", event: "push", headSha: SHA, mainSha: SHA };

const secrets: JobFacts = { id: 1, name: "Secret scan (gitleaks)", conclusion: "success", annotations: [] };
const linux: JobFacts = { id: 2, name: "Lint, typecheck, test", conclusion: "success", annotations: [] };
const macos: JobFacts = { id: 3, name: "macOS sandbox tests", conclusion: "cancelled", annotations: [NOT_ACQUIRED_MESSAGE, CAPACITY_NOTICE] };

describe("decide", () => {
  it("re-runs the one job GitHub never gave a runner (run 49672748567)", () => {
    expect(NOT_ACQUIRED_MESSAGE).toContain(NOT_ACQUIRED);
    expect(decide(run, [secrets, linux, macos])).toEqual({ rerun: true, jobIds: [3], reason: "runner not acquired: macOS sandbox tests" });
  });

  it("re-runs every job when all failures are runner failures, from the nightly run too", () => {
    const linuxStuck: JobFacts = { ...linux, conclusion: "cancelled", annotations: [NOT_ACQUIRED_MESSAGE] };
    const decision = decide({ ...run, event: "schedule" }, [secrets, linuxStuck, { ...macos, conclusion: "timed_out" }]);
    expect(decision).toEqual({ rerun: true, jobIds: [2, 3], reason: "runner not acquired: Lint, typecheck, test, macOS sandbox tests" });
  });

  it("does not re-run a real failure, alone or next to a runner failure", () => {
    const failing: JobFacts = { ...linux, conclusion: "failure", annotations: [REAL_FAILURE] };
    expect(decide(run, [secrets, failing])).toEqual({ rerun: false, reason: "not a runner failure: Lint, typecheck, test" });
    expect(decide(run, [secrets, failing, macos])).toEqual({ rerun: false, reason: "not a runner failure: Lint, typecheck, test" });
  });

  it("does not re-run a failed job without annotations, or one with only the capacity notice", () => {
    expect(decide(run, [{ ...macos, annotations: [] }])).toEqual({ rerun: false, reason: "not a runner failure: macOS sandbox tests" });
    expect(decide(run, [{ ...macos, annotations: [CAPACITY_NOTICE] }])).toEqual({ rerun: false, reason: "not a runner failure: macOS sandbox tests" });
  });

  it("re-runs the parts that got no runner, and leaves out the required check that failed with them", () => {
    const part: JobFacts = { id: 4, name: "Part: Linux integration tests 2/3", conclusion: "cancelled", annotations: [NOT_ACQUIRED_MESSAGE] };
    const required: JobFacts = { ...linux, conclusion: "failure", annotations: [REAL_FAILURE] };
    expect(decide(run, [secrets, part, required])).toEqual({ rerun: true, jobIds: [4], reason: "runner not acquired: Part: Linux integration tests 2/3" });
    const broken: JobFacts = { id: 5, name: "Part: unit tests and mutation dry run", conclusion: "failure", annotations: [REAL_FAILURE] };
    expect(decide(run, [part, broken, required])).toEqual({ rerun: false, reason: "not a runner failure: Part: unit tests and mutation dry run, Lint, typecheck, test" });
  });

  it("re-runs once: never a second attempt", () => {
    expect(decide({ ...run, attempt: 2 }, [macos])).toEqual({ rerun: false, reason: "attempt 2: one automatic re-run only" });
  });

  it("never re-runs a superseded head", () => {
    expect(decide({ ...run, mainSha: "0".repeat(40) }, [macos])).toEqual({
      rerun: false,
      reason: `head ${SHA} is no longer the tip of main (${"0".repeat(40)})`,
    });
  });

  it("only acts on failed runs on main from a push or the schedule", () => {
    expect(decide({ ...run, branch: "feature" }, [macos])).toEqual({ rerun: false, reason: "branch feature is not main" });
    expect(decide({ ...run, event: "pull_request" }, [macos])).toEqual({ rerun: false, reason: "event pull_request is not push or schedule" });
    expect(decide({ ...run, event: "workflow_dispatch" }, [macos])).toEqual({ rerun: false, reason: "event workflow_dispatch is not push or schedule" });
    expect(decide({ ...run, conclusion: "cancelled" }, [macos])).toEqual({ rerun: false, reason: "run concluded cancelled, not failure" });
    expect(decide({ ...run, conclusion: null }, [macos])).toEqual({ rerun: false, reason: "run concluded null, not failure" });
  });

  it("needs a failed job, and ignores skipped and unfinished jobs", () => {
    expect(decide(run, [secrets, linux])).toEqual({ rerun: false, reason: "no failed job" });
    expect(decide(run, [{ ...linux, conclusion: "skipped" }, { ...secrets, conclusion: null }, macos])).toEqual({
      rerun: true,
      jobIds: [3],
      reason: "runner not acquired: macOS sandbox tests",
    });
  });
});
