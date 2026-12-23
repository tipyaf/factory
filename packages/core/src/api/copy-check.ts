import { CHECK_TIMEOUT_MS, type CopyCheck, checkLate, checkUsable } from "../rules/answers.ts";
import type { StatusReport } from "../rules/status.ts";
import type { Clock } from "./api.ts";

export interface CopyCheckOptions {
  readonly status: () => Promise<StatusReport>;
  readonly lastImport: () => number | null;
  readonly clock: Clock;
}

/** One check of the copy at a time, shared by the requests that wait for it. */
export function createCopyCheck({ status, lastImport, clock }: CopyCheckOptions): { get(importId?: number | null): Promise<CopyCheck> } {
  let last: CopyCheck | undefined;
  let running: Promise<CopyCheck> | undefined;

  function check(): Promise<CopyCheck> {
    const started = { startedAt: clock.steady(), checkedAt: clock.now().toISOString(), importId: lastImport() };
    return new Promise((resolve) => {
      let ended = false;
      const end = (report: StatusReport | null) => {
        if (ended) return;
        ended = true;
        cancel();
        running = undefined;
        last = { ...started, report: checkLate(started.startedAt, clock.steady()) ? null : report };
        resolve(last);
      };
      const cancel = clock.after(CHECK_TIMEOUT_MS, () => {
        end(null);
      });
      void Promise.resolve()
        .then(status)
        .then(end, () => {
          end(null);
        });
    });
  }

  return {
    get: (importId) => {
      if (running !== undefined) return running;
      if (last !== undefined && checkUsable(last, clock.steady(), importId === undefined ? lastImport() : importId)) return Promise.resolve(last);
      running = check();
      return running;
    },
  };
}
