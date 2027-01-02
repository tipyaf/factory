import { expect, it } from "vitest";
import { withTestWorkers } from "../../../src/story/test-workers.ts";

/** The decision alone (CODE-004); what reaches a command, an agent and the preflight is REQ-086/S-2/AC-8, in schedule-run-machine.test.ts. */
it("the share of the test workers: a third of the cores above a ceiling of 1, never under 1, and a value that is set wins", () => {
  const workers = (ceiling: number, cores: number, set?: string): string | undefined => withTestWorkers({ VITEST_MAX_WORKERS: set }, ceiling, cores)["VITEST_MAX_WORKERS"];
  expect([workers(2, 12), workers(8, 11), workers(2, 2), workers(2, 12, "")]).toEqual(["4", "3", "1", "4"]);
  expect([workers(1, 12), workers(1, 12, "2"), workers(8, 12, "2")]).toEqual([undefined, "2", "2"]);
  const env = { PATH: "/bin" };
  expect(withTestWorkers(env, 2, 12)).toEqual({ PATH: "/bin", VITEST_MAX_WORKERS: "4" });
  expect(env).toEqual({ PATH: "/bin" });
});
