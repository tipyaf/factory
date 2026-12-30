import { describe, expect, it } from "vitest";
import { requestStatus } from "../../../src/measure/status.ts";
import type { StepRecord } from "../../../src/story/steps.ts";
import { BRANCH, facts, MAIN, source, step, type Facts } from "../../support/status-facts.ts";

const R = "REQ-010";
const OTHER = "REQ-911";
const URL = "https://github.com/example/factory/pull/10";

const T1 = "2026-12-10T10:00:00.000Z";
const T2 = "2026-12-10T11:00:00.000Z";
const T3 = "2026-12-10T12:00:00.000Z";
const T4 = "2026-12-10T13:00:00.000Z";

const landed = [step(T1, `${R}/S-1`, "landed"), step(T2, `${R}/S-2`, "landed")];
const checked = step(T3, R, "request_checked", { result: "pass" });
const opened = step(T4, R, "pr_opened", { url: URL });

/** `main` holds these records of the request, which has an integration branch; `ahead` names the requests that are ahead. */
function onMain(steps: readonly StepRecord[], ahead: readonly string[]): Facts {
  return facts({
    requests: { [R]: {}, [OTHER]: {} },
    sources: [source(MAIN, true, { steps: [...steps] })],
    branches: { [R]: [{ name: BRANCH, tip: T4 }] },
    ahead,
  });
}

describe("requestStatus of a request that is ahead of main", () => {
  it("REQ-083/S-4/AC-1 landed records on main and a pull request are pr_open when the request is ahead, merged when only another one is", () => {
    const steps = [...landed, checked, opened];

    const ahead = requestStatus(onMain(steps, [R]), R);

    expect(ahead.state).toBe("pr_open");
    expect(ahead.url).toBe(URL);
    expect(requestStatus(onMain(steps, [OTHER]), R).state).toBe("merged");
  });

  it("REQ-083/S-4/AC-1 without a pull request, a request that is ahead is built after a passing check, else building", () => {
    expect(requestStatus(onMain([...landed, checked], [R]), R).state).toBe("built");
    expect(requestStatus(onMain(landed, [R]), R).state).toBe("building");
  });
});
